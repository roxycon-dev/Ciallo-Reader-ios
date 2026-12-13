import { abortable, throwIfAborted } from '@core/download/abortable';
import { buildGenericCoverHeaders, GenericCoverLoader } from '@core/library/genericCoverLoader';
import { detectImageExt, probeImageSize } from '@core/parser/imageBytes';
import type { BookSource } from '@core/source/bookSource';
import { parseImportedMediaReference } from '@core/source/js/importedComicSourceNetwork';
import { MEDIA_SCOPE_HEADER } from '@core/source/js/importedComicSources';
import { checkSourceUrl, insecureCredentialViolation } from '@core/source/networkCalls';
import type { HttpClient } from './interfaces';
import { requestSourceMedia } from './sourceMediaHttp';
import { HttpRequestScheduler } from './ios-native/httpRequestScheduler';

const MAX_BYTES = 8 * 1024 * 1024;
const CACHE_BYTES = 16 * 1024 * 1024;
const CACHE_ENTRIES = 96;
const CACHE_TTL = 5 * 60_000;
const NO_COOKIES = { getCookie: () => null };

export interface CoverResource {
  blob: Blob | null;
  /** A public image can be displayed directly if CORS blocked the byte request. */
  fallback: string | null;
}
interface InFlight {
  controller: AbortController;
  users: number;
  result: Promise<CoverResource>;
}

export function normalizeCoverUrl(path: string): string {
  const value = path.trim();
  return value.startsWith('//') ? 'https:' + value : value;
}

function checkedUrl(url: string, source: BookSource | null): string {
  const media = parseImportedMediaReference(url);
  if (media && source && source.id !== 'js_' + media.scope) throw new Error('封面与书源不匹配');
  if (!media && source?.id.startsWith('js_import_')) throw new Error('缺少本地漫画源媒体标识');
  const target = media?.url ?? url;
  checkSourceUrl(target);
  const parsed = new URL(target);
  if (parsed.username || parsed.password) throw new Error('封面地址不能包含账号信息');
  return media ? url : parsed.href;
}

function imageType(bytes: Uint8Array): string | null {
  // Image CDNs also use application/octet-stream, or even the wrong content type.
  // Check the file itself so a successful HTML challenge never enters the cache.
  const ext = detectImageExt(bytes);
  if (ext) return ext === 'jpg' ? 'image/jpeg' : 'image/' + ext;
  const tag = String.fromCharCode(...bytes.subarray(0, 16));
  if (tag.startsWith('RIFF') && tag.slice(8, 12) === 'WEBP') return 'image/webp';
  if (tag.startsWith('BM')) return 'image/bmp';
  if (tag.slice(4, 8) === 'ftyp') {
    if (/^avi[fs]$/.test(tag.slice(8, 12))) return 'image/avif';
    if (/^hei[cf]$/.test(tag.slice(8, 12))) return 'image/heic';
  }
  return null;
}

/** Bound native byte transfers separately from the worker pool. Each view owns its own object URL. */
export class SourceCoverLoader {
  private readonly owners = new WeakMap<BookSource, number>();
  private nextOwner = 1;
  private readonly pending = new Map<string, InFlight>();
  private readonly cache = new Map<string, { blob: Blob; fallback: string; expires: number }>();
  private bytes = 0;
  // Keep space for chapter and discovery requests on the same host.
  private readonly transfers = new HttpRequestScheduler(6, 3);

  constructor(private readonly http: HttpClient) {}

  private key(path: string, source: BookSource | null): string {
    if (source && !this.owners.has(source)) this.owners.set(source, this.nextOwner++);
    return String(source ? this.owners.get(source) : 0) + ':' + path;
  }

  private remove(key: string): void {
    const old = this.cache.get(key);
    if (old && this.cache.delete(key)) this.bytes -= old.blob.size;
  }

  invalidate(path: string, source: BookSource | null, blob: Blob): void {
    const key = this.key(normalizeCoverUrl(path), source);
    if (this.cache.get(key)?.blob === blob) this.remove(key);
  }

  async load(raw: string, source: BookSource | null, signal: AbortSignal): Promise<CoverResource> {
    throwIfAborted(signal);
    const path = normalizeCoverUrl(raw);
    const key = this.key(path, source);
    const cached = this.cache.get(key);
    if (cached && cached.expires > Date.now()) {
      this.cache.delete(key);
      this.cache.set(key, cached);
      return { blob: cached.blob, fallback: cached.fallback };
    }
    this.remove(key);
    let job = this.pending.get(key);
    if (!job) {
      const controller = new AbortController();
      const result = this.resolve(path, source, controller.signal, key).finally(() => {
        if (this.pending.get(key)?.controller === controller) this.pending.delete(key);
      });
      job = { controller, result, users: 0 };
      this.pending.set(key, job);
    }
    job.users++;
    try { return await abortable(job.result, signal); }
    finally {
      if (--job.users === 0 && this.pending.get(key) === job) {
        this.pending.delete(key);
        job.controller.abort();
      }
    }
  }

  private async resolve(path: string, source: BookSource | null, signal: AbortSignal, key: string): Promise<CoverResource> {
    const original = checkedUrl(path, source);
    const request = source?.resolveCover
      ? await source.resolveCover(original, signal)
      : { url: original, headers: await source?.getCoverHeaders(original) ?? {} };
    throwIfAborted(signal);
    const url = checkedUrl(request.url, source);
    const media = parseImportedMediaReference(url);
    if (media?.scope !== parseImportedMediaReference(original)?.scope) throw new Error('封面来源已变化');
    const headers = Object.keys(request.headers).length
      ? buildGenericCoverHeaders({ url, cookie: null, existingHeaders: request.headers })
      : GenericCoverLoader.get({ cookies: NO_COOKIES }).headersFor(url);
    const values = new Map(Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value]));
    const scope = values.get(MEDIA_SCOPE_HEADER.toLowerCase());
    if (scope !== undefined && (!media || scope !== media.scope)) throw new Error('封面与书源不匹配');
    const violation = insecureCredentialViolation(media?.url ?? url, (name) => values.get(name));
    if (violation) throw new Error(violation);
    const publicImage = !media && [...values.keys()].every((name) =>
      ['user-agent', 'accept', 'accept-language', 'referer', 'origin', 'cache-control', 'pragma', 'priority', 'connection', 'accept-encoding'].includes(name));
    const fallback = publicImage ? url : null;

    let response;
    const release = await this.transfers.acquire(new URL(media?.url ?? url).hostname, signal);
    try {
      throwIfAborted(signal);
      response = await requestSourceMedia(this.http, {
        url, headers, signal, timeoutMs: 15_000, maxResponseBytes: MAX_BYTES,
      });
    } catch (error) {
      if (signal.aborted || !fallback) throw error;
      return { blob: null, fallback };
    } finally { release(); }
    throwIfAborted(signal);
    const bytes = response.body;
    if (bytes.byteLength > MAX_BYTES) throw new Error('封面图片过大');
    const type = imageType(bytes);
    if (response.status < 200 || response.status >= 300 || !type) {
      if (fallback) return { blob: null, fallback };
      throw new Error('书源未返回有效封面');
    }
    const size = probeImageSize(bytes);
    if (size && size.width * size.height > 20_000_000) throw new Error('封面像素过多');
    const blob = new Blob([bytes as Uint8Array<ArrayBuffer>], { type });
    const privateResponse = Object.entries(response.headers).some(([name, value]) =>
      name.toLowerCase() === 'set-cookie' || (name.toLowerCase() === 'cache-control' && /private|no-store|no-cache/i.test(value)));
    if (fallback && !privateResponse) {
      this.cache.set(key, { blob, fallback, expires: Date.now() + CACHE_TTL });
      this.bytes += blob.size;
      while (this.bytes > CACHE_BYTES || this.cache.size > CACHE_ENTRIES) this.remove(this.cache.keys().next().value!);
    }
    return { blob, fallback };
  }
}

const clients = new WeakMap<HttpClient, SourceCoverLoader>();
export function sourceCoverLoader(http: HttpClient): SourceCoverLoader {
  let loader = clients.get(http);
  if (!loader) { loader = new SourceCoverLoader(http); clients.set(http, loader); }
  return loader;
}
