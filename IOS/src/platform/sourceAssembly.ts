import type { FileSystemApi, HttpClient, SecureStore } from '@platform/interfaces';
import { SourceManager } from '@core/source/sourceManager';
import type { SourceStorage } from '@core/source/sourceManager';
import { AutoNovelSource } from '@core/source/impl/autoNovelSource';
import { IxdzsSource } from '@core/source/impl/ixdzsSource';
import { Wenku8LibrarySource } from '@core/source/impl/wenku8LibrarySource';
import { MangaDexSource } from '@core/source/impl/mangaDexSource';
import { XbookcnSource } from '@core/source/impl/xbookcnSource';
import { WebNovelSource } from '@core/source/impl/webNovelSource';
import { CopyMangaNovelSource } from '@core/source/impl/copyMangaNovelSource';
import { PublicNovelSource } from '@core/source/impl/publicNovelSource';
import { QidianNovelSource } from '@core/source/impl/qidianNovelSource';
import { FanqieSource } from '@core/source/impl/fanqieSource';
import { AliceSwSource } from '@core/source/impl/aliceSwSource';
import { verifySourceWebsite } from './ios-native/websiteVerification';
import { JsonBookSource } from '@core/source/impl/jsonBookSource';
import { importFromJsonString } from '@core/source/importer/sourceImporter';
import { SourceResult, type SourceResult as SourceResultType } from '@core/source/sourceResult';
import { ComicSource } from '@core/source/comicSource';
import { attachComicSourceResolver } from '@core/comic/comicChapters';

const XBOOKCN_VERIFICATION_KEY = 'source.xbookcn.verification.v1';

function xbookcnVerificationStore(secure: SecureStore) {
  return {
    async read(): Promise<{ cookie: string; userAgent: string } | null> {
      const raw = await secure.get(XBOOKCN_VERIFICATION_KEY);
      if (raw === null) return null;
      try {
        const value = JSON.parse(raw) as { cookie?: unknown; userAgent?: unknown } | null;
        return typeof value?.cookie === 'string' && typeof value.userAgent === 'string'
          ? { cookie: value.cookie, userAgent: value.userAgent }
          : null;
      } catch { return null; }
    },
    async write(session: { cookie: string; userAgent: string } | null) {
      if (session === null) await secure.remove(XBOOKCN_VERIFICATION_KEY);
      else await secure.set(XBOOKCN_VERIFICATION_KEY, JSON.stringify(session));
    },
  };
}

/** Every source, including restored custom sources, uses the platform HTTP client. */
export function createAppSourceManager(storage: SourceStorage, http: HttpClient): SourceManager {
  return new SourceManager(storage, {
    importFromJsonString(json) {
      const result = importFromJsonString(json);
      return result.kind === 'success'
        ? SourceResult.Success(new JsonBookSource(result.data.config, http))
        : result;
    },
  });
}

/** Registration itself does no network IO and preserves saved enable states. */
export async function registerAppBuiltinSources(
  manager: SourceManager,
  http: HttpClient,
  fs?: FileSystemApi,
  secure?: SecureStore,
): Promise<void> {
  await manager.initialize();
  for (const source of [
    new AutoNovelSource({ client: http }),
    new Wenku8LibrarySource({ client: http, ...(fs ? { fs } : {}) }),
    new IxdzsSource({ client: http }),
    new PublicNovelSource('quanben', { client: http }),
    new PublicNovelSource('ihuaben', { client: http }),
    new PublicNovelSource('sfacg', { client: http }),
    new FanqieSource({ client: http }),
    new WebNovelSource('sudugu', http),
    new WebNovelSource('biquge_co', http),
    new WebNovelSource('dingdian888', http),
    new WebNovelSource('xyuzhaiwu', http),
    new CopyMangaNovelSource(http),
    new QidianNovelSource({ client: http }),
    new MangaDexSource({ client: http }),
    // 书阁（po18 系成人小说）：始终注册，不跟随成人源开关。
    new XbookcnSource({ client: http,
      ...(secure === undefined ? {} : { session: xbookcnVerificationStore(secure) }),
      ...(typeof navigator === 'undefined' ? {} : { userAgent: navigator.userAgent }),
      verify: async (url, userAgent, signal) => {
      const result = await verifySourceWebsite(url, userAgent, false, signal, { isolatedCookies: true });
      if (!result.verified) return { cookie: '' };
      const target = new URL(url);
      return { cookie: result.cookies.filter((cookie) => {
        const domain = cookie.domain.toLowerCase().replace(/^\./, '');
        const path = cookie.path || '/';
        const appliesToPath = target.pathname === path || target.pathname.startsWith(path.endsWith('/') ? path : `${path}/`);
        return (target.hostname === domain || target.hostname.endsWith(`.${domain}`)) && appliesToPath
          && (!cookie.secure || target.protocol === 'https:') && (!cookie.expires || cookie.expires > Date.now())
          && !/[;\r\n]/.test(cookie.name + cookie.value);
      }).map((cookie) => `${cookie.name}=${cookie.value}`).join('; ') };
    } }),
    // 爱丽丝书屋（alicesw）：多线路自动切换，同样始终注册。
    new AliceSwSource({ client: http }),
  ]) {
    await manager.registerSource(source);
  }
  attachComicSourceResolver(async (id) => {
    const source = manager.getSource(id);
    if (!(source instanceof ComicSource) || !manager.isSourceEnabled(id)) return null;
    // Catalog reads can await cached data before using this port.
    const current = (): ComicSource => {
      if (!manager.isSourceEnabled(id) || manager.getSource(id) !== source) throw new Error('当前书源不可用');
      return source;
    };
    const unwrap = <T>(result: SourceResultType<T>): T => {
      if (result.kind === 'error') throw result.exception;
      return result.data;
    };
    return {
      name: source.name,
      supportOnlineText: source.capabilities.supportOnlineText,
      getChapters: async (bookId) => unwrap(await current().getChapters(bookId)),
      getChapterImages: async (chapterId) => unwrap(await current().getChapterImages(chapterId)),
      getChapterImageHeaders: async (chapterId, urls) => current().getChapterImageHeaders(chapterId, urls),
    };
  });
}
