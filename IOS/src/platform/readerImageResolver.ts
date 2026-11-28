import type { FileSystemApi, HttpClient } from '@platform/interfaces';
import type { InlineImageDecoder } from '@core/reader/readerScreenLogic';
import { unzipSync } from 'fflate';
import { probeImageMime, probeImageSize } from '@core/parser/imageBytes';
import { parseImportedMediaReference } from '@core/source/js/importedComicSourceNetwork';
import { requestSourceMedia } from './sourceMediaHttp';

/**
 * `epzip:` 引用（EPUB 文件 + 包内条目）→ (磁盘路径, 归档条目) 的解析。
 *
 * 逐行对应 `NovelInlineImages.kt:103-115 epubImageRef(spec)`：
 * ```kotlin
 * if (!spec.startsWith("epzip:")) return null
 * val body = spec.removePrefix("epzip:")
 * val sep = body.indexOf('!')
 * if (sep <= 0 || sep == body.lastIndex) return null
 * val location = body.substring(0, sep)
 * val file = if (location.startsWith("file:")) {
 *     val uri = android.net.Uri.parse(location)
 *     File(uri.path ?: return null)
 * } else File(location)
 * val entry = normalizeEpubEntryName(body.substring(sep + 1)) ?: return null
 * ```
 */
export function epubImageRef(spec: string): { path: string; entry: string } | null {
  if (!spec.startsWith('epzip:')) return null;
  const body = spec.slice('epzip:'.length);
  const separator = body.indexOf('!');
  // Kotlin `sep <= 0 || sep == body.lastIndex`：空位置 / 空条目都直接放弃。
  if (separator <= 0 || separator === body.length - 1) return null;
  const location = body.slice(0, separator);
  // Kotlin 走 `Uri.parse(location).path`：`file:` URI 的 **path 分量**，且已解百分号转义。
  // 端口此前只 `replace(/^file:\/\//, "")`，于是 `…/我的 书.epub` 这种带 `%20` 的
  // `Uri.fromFile()` 输出（Android 侧就是这么写的）在 iOS 上永远打不开。
  const path = location.startsWith('file:') ? decodeFileUriPath(location) : location;
  if (path === null) return null;
  const entry = normalizeEpubEntryName(body.slice(separator + 1));
  return entry === null ? null : { path, entry };
}

/** `android.net.Uri.parse(fileUri).path`（`file:` 前缀剥掉后的路径分量 + 百分号解码）。 */
function decodeFileUriPath(location: string): string | null {
  const raw = location.replace(/^file:\/\//, '');
  if (raw.length === 0) return null;
  try {
    return decodeURIComponent(raw);
  } catch {
    // 非法百分号转义：Android 的 `Uri.parse` 会把坏序列原样留在 path 里，不抛错。
    return raw;
  }
}

/**
 * `NovelInlineImages.kt:118-130 normalizeEpubEntryName(raw)`：修好
 * Android `/data/user/0` ↔ `/data/data` 时代留在库里的相对路径，再逐段折叠 `.` / `..`：
 * ```kotlin
 * val name = raw.replace('\\', '/')
 * val legacy = Regex("""^(?:\.\./)+(?:[^/]+/)*cache/epub_\d+/(.+)$""").matchEntire(name)
 * val relative = legacy?.groupValues?.get(1) ?: name
 * if (relative.startsWith('/') || Regex("^[A-Za-z]:").containsMatchIn(relative)) return null
 * ".." -> if (segments.isEmpty()) return null else segments.removeAt(segments.lastIndex)
 * ```
 * 端口此前只有一句 `entryPath.split('/').includes('..')`：**多段 `..` 一律判死**
 * （Kotlin 是折叠，`a/../b.png` → `b.png`），也没有 legacy 前缀修复 —— 从 Android
 * 迁移过来的书里那些 `../../cache/epub_1/OPS/pic.png` 全部读不出来。
 */
export function normalizeEpubEntryName(raw: string): string | null {
  const name = raw.replace(/\\/g, '/');
  const legacy = /^(?:\.\.\/)+(?:[^/]+\/)*cache\/epub_\d+\/(.+)$/.exec(name);
  const relative = legacy?.[1] ?? name;
  if (relative.startsWith('/') || /^[A-Za-z]:/.test(relative)) return null;
  const segments: string[] = [];
  for (const part of relative.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') {
      if (segments.length === 0) return null;
      segments.pop();
      continue;
    }
    segments.push(part);
  }
  return segments.length === 0 ? null : segments.join('/');
}

/**
 * `blob:` 的 `type`。
 *
 * 内容优先（`probeImageMime` = Android `BitmapFactory.Options.outMimeType` 的同构），
 * 内容认不出时才退回扩展名 —— 这正是 `VerticalNovelBody.kt:302-308` 那张表的形状
 * （`png`/`webp`/`gif`/`bmp` 显式列出、其余落 `image/jpeg`）。补两处 Kotlin 表里没有
 * 但对 WKWebView 必需的分支：AVIF / HEIF 必须报自己的类型，否则 `blob:` 一律按
 * `image/jpeg` 处理，Safari 会拒绝解码 —— 而这些图片正是 `looksDecodable` 放行的那批。
 *
 * 注意 `probeImageMime` 对**认不出**的字节返回 `"image/jpeg"`（Kotlin `else` 分支），
 * 所以它不能用来判「认出了」；这里先用 `probeImageSize` 确认能认，再取 MIME。
 */
function imageMime(bytes: Uint8Array, path: string): string {
  if (probeImageSize(bytes) !== null) return probeImageMime(bytes);
  const brand = isoBmffBrand(bytes);
  if (brand !== null) return /avif|avis/.test(brand) ? 'image/avif' : 'image/heic';
  const extension = path.split('.').pop()?.toLowerCase();
  if (extension === 'png') return 'image/png';
  if (extension === 'webp') return 'image/webp';
  if (extension === 'gif') return 'image/gif';
  if (extension === 'bmp') return 'image/bmp';
  if (extension === 'avif') return 'image/avif';
  if (extension === 'heic' || extension === 'heif') return 'image/heic';
  return 'image/jpeg';
}

/** ISO-BMFF 的 `ftyp` brand（`avif` / `avis` / `heic` / `heix` / `mif1` …），非容器为 null。 */
function isoBmffBrand(bytes: Uint8Array): string | null {
  if (bytes.length < 12) return null;
  if (bytes[4] !== 0x66 || bytes[5] !== 0x74 || bytes[6] !== 0x79 || bytes[7] !== 0x70) return null;
  let brand = '';
  for (let index = 8; index < 12; index += 1) brand += String.fromCharCode(bytes[index] as number);
  return brand;
}

function looksDecodable(bytes: Uint8Array): boolean {
  if (bytes.length === 0) return false;
  return probeImageSize(bytes) !== null || isoBmffBrand(bytes) !== null;
}

/**
 * Resolve app-private illustration paths without treating them as web URLs.
 *
 * Kotlin 侧同一件事由 `NovelImageCache.decodeSampled` / `decodeSampledFromEpub`
 * （`NovelInlineImages.kt:142-167`）完成：读字节 → `BitmapFactory` 判良 → 交给
 * Compose `Image`。WKWebView 读不了应用私有路径，`<img src>` 必须是 `blob:`，
 * 所以这里的产物是「一次性 object URL」，其余语义逐条对齐 Kotlin：
 *
 *   · **缓存键 = 图片 path**（`NovelImageCache` 是 `LruCache<String, Bitmap>`，
 *     key 就是 token 里那段 spec，含整条 `epzip:` 引用）：同一 path 重复进入
 *     （翻页来回）只解码一次，与 Android 一致；命中即「最近使用」（`LruCache`
 *     的 touch 语义，淘汰时先丢最久没碰过的）；
 *   · **失败不进缓存**（`NovelImageCache.put` 只在 `?.also { put(path, it) }` 里被调用，
 *     解码失败什么都不写）：端口此前把 `null` 也钉死在缓存里，于是「这次没读到」
 *     会永久变成「以后也读不到」，翻回去也不会重试；
 *   · **判良失败 → null**（`decodeSampled` 的 `if (opts.outWidth <= 0 || …) return null`）：
 *     调用方据此显示「图片读取失败」，而不是拿到一个裂图的 `blob:`；
 *   · **相邻页预热覆盖全部图片**（`prewarm(paths)` 只过滤空串 / 已缓存），
 *     并且和 Kotlin 的 `prewarmGate = Semaphore(1)` 一样串行解码。
 */
export function createFileInlineImageDecoder(
  fs: FileSystemApi,
  http?: HttpClient,
): InlineImageDecoder & { dispose(): void } {
  const cache = new Map<string, Promise<string | null>>();
  const urls = new Set<string>();
  let disposed = false;
  /** Kotlin `prewarmGate = Semaphore(1)`：预热串行，避免一次翻页就把整页大图同时拽进内存。 */
  let prewarm: Promise<void> = Promise.resolve();
  const resolve = (path: string): Promise<string | null> => {
    if (/^(https?:|data:|blob:|capacitor:)/i.test(path)) return Promise.resolve(path);
    const existing = cache.get(path);
    if (existing) {
      // `LruCache.get` 会把命中的条目挪到队尾；`Map` 靠 delete+set 复刻同样的顺序。
      cache.delete(path);
      cache.set(path, existing);
      return existing;
    }
    const pending = (async () => {
      try {
        let bytes: Uint8Array;
        if (parseImportedMediaReference(path) !== null) {
          if (http === undefined) return null;
          const response = await requestSourceMedia(http, { url: path, timeoutMs: 15_000, maxResponseBytes: 8 * 1024 * 1024 });
          if (response.status < 200 || response.status >= 300) return null;
          bytes = response.body;
        } else if (path.startsWith('epzip:')) {
          const reference = epubImageRef(path);
          if (reference === null) return null;
          const archive = await fs.readFile(reference.path);
          const entries = unzipSync(archive, { filter(entry) {
            if (entry.name.toLowerCase() !== reference.entry.toLowerCase()) return false;
            if (entry.originalSize > 32 * 1024 * 1024) throw new Error('EPUB 插图过大');
            return true;
          } });
          const entry = Object.entries(entries).find(([name]) => name.toLowerCase() === reference.entry.toLowerCase());
          if (!entry) return null;
          bytes = entry[1];
        } else bytes = await fs.readFile(path.replace(/^file:\/\//, ''));
        if (disposed) return null;
        // `NovelInlineImages.kt:159-167 decodeSampled` —— `outWidth <= 0 || outHeight <= 0`
        // 就是「这不是一张能解码的图」。Kotlin 此时返回 null，`NovelInlineImage` 走到
        // `else if (decodeDone) Text(tr("图片读取失败"))`；端口此前**不判良**，把任意字节
        // 包成 `blob:` 交出去，`<img>` 只会裂图，「图片读取失败」永远不出现。
        if (!looksDecodable(bytes)) return null;
        const url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: imageMime(bytes, path) }));
        urls.add(url);
        if (cache.size > 32) {
          const key = cache.keys().next().value;
          if (key !== undefined && key !== path) {
            void cache.get(key)?.then((oldUrl) => {
              if (oldUrl) {
                URL.revokeObjectURL(oldUrl);
                urls.delete(oldUrl);
              }
            });
            cache.delete(key);
          }
        }
        return url;
      } catch {
        return null;
      }
    })();
    cache.set(path, pending);
    // 失败（含异常）不留在缓存里：下一次 resolve 会重试，与 `NovelImageCache` 只 put 成功位图一致。
    void pending.then((url) => {
      if (url === null && cache.get(path) === pending) cache.delete(path);
    }, () => {
      if (cache.get(path) === pending) cache.delete(path);
    });
    return pending;
  };
  return {
    resolve,
    /**
     * `NovelInlineImages.kt:170-188 prewarm(paths)`：
     * `paths.filter { it.isNotBlank() && get(it) == null && inflight.add(it) }` ——
     * **全部**路径，只跳过空串与已在缓存里的。端口此前写成 `paths.slice(0, 4)`，
     * 一页超过 4 张图时后面的图仍然在翻页动画里现解码，正是 Kotlin 这段预热要治的
     * 「翻页背后灰白、翻完才出图」。
     */
    prewarm: (paths) => {
      for (const path of paths) {
        if (disposed || path.trim().length === 0 || cache.has(path)) continue;
        prewarm = prewarm.then(() => {
          if (disposed || cache.has(path)) return undefined;
          return resolve(path).then(() => undefined, () => undefined);
        });
      }
    },
    dispose() {
      disposed = true;
      for (const url of urls) URL.revokeObjectURL(url);
      urls.clear();
      cache.clear();
    },
  };
}
