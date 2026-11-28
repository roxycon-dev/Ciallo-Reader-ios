/**
 * Android 1.6.9 parity: the single comic image loader injects the *per-source* jar
 * cookie for **any** source.
 *
 * ```kotlin
 * // OnlineComicReaderScreen.kt:320-323
 * if (original.headers.names().none { it.equals("Cookie", ignoreCase = true) }) {
 *     val cookie = JsCookieJar.cookieHeader(context, original.url.toString())
 *     if (cookie.isNotBlank()) builder.header("Cookie", cookie)
 * }
 * ```
 *
 * `JsComicSource.mediaHeaders` used to return early for every repository/bundled
 * source, so only user-imported sources ever picked up a cookie. These cases pin the
 * repository branch (add-only, never overwrite, no transport-scope marker) and confirm
 * the imported branch is byte-for-byte unchanged.
 */
import { describe, expect, it, vi } from 'vitest';
import { JsComicSource, type JsComicSourceDeps } from '@core/source/js/jsComicSource';
import { importedRuntimeKey, MEDIA_SCOPE_HEADER } from '@core/source/js/importedComicSources';
import { createMemoryKeyValueStorage } from '@core/source/js/jsPlatform';

const IMAGE = 'https://img.example.com/pages/1.jpg';
const JAR_COOKIE = 'session=abc; uid=7';

/**
 * A trusted bundled (non-imported) source with an inert provider: the engine never
 * evaluates the script — it only answers `onThumbnailLoad`, which is the caller that
 * supplies media headers, exactly like the Kotlin `getCoverHeaders` path.
 */
function bundledSource(
  key: string,
  options: {
    readonly imported?: boolean;
    /** Per-source jar contents — one string per source, never shared. */
    readonly jar?: string;
    /** Headers the source script asks for (`onThumbnailLoad(...).headers`). */
    readonly thumbnailHeaders?: Record<string, string>;
  } = {},
) {
  const cookieHeader = vi.fn((url: string) => (url === IMAGE ? (options.jar ?? '') : ''));
  const engine = {
    call: vi.fn(async (code: string) => {
      if (!code.includes('onThumbnailLoad')) return null;
      if (options.thumbnailHeaders === undefined) return JSON.stringify({ ok: true, data: null });
      return JSON.stringify({ ok: true, data: { headers: options.thumbnailHeaders } });
    }),
    setLoggedIn: vi.fn(),
    isLoggedIn: () => false,
    fetchImageBytes: vi.fn(async () => null),
    transformImageBlocking: vi.fn(async () => null),
  };
  const deps = {
    restrictedSourceHttp: true,
    verificationPrefs: createMemoryKeyValueStorage(),
    files: {
      filesDir: () => '', cacheDir: () => 'cache', exists: () => false, length: () => 0,
      readBytes: () => null, readText: () => null, writeBytes: vi.fn(), writeText: vi.fn(),
      delete: vi.fn(), mkdirs: vi.fn(), toFileUrl: (path: string) => `file://${path}`,
      readAsset: () => null, listFiles: () => [],
    },
    imageProbe: { loadBitmap: vi.fn(async () => null) },
    dialogs: { defaultUserAgent: () => 'fixture-ua' },
    verifyWebsite: vi.fn(async () => true),
    elapsedRealtime: () => 0,
    cookieHeader,
    createEngine: vi.fn(() => engine),
    veneraRuntime: () => '',
    delay: async () => {},
    dom: { parse: () => null },
  } as unknown as JsComicSourceDeps;
  const source = new JsComicSource(
    deps,
    key,
    '验收漫画源',
    '1.0',
    '',
    false,
    false,
    options.imported === true ? 'FixtureComic' : null,
    false,
    true,
  );
  return { source, cookieHeader, engine };
}

const lowerKeys = (headers: Readonly<Record<string, string>>): string[] =>
  Object.keys(headers).map((key) => key.toLowerCase());

describe('comic media headers carry the per-source jar cookie', () => {
  it('(a) adds the repository source jar cookie without changing the other headers', async () => {
    const bundled = bundledSource('bundled_reader', {
      jar: JAR_COOKIE,
      thumbnailHeaders: { Referer: 'https://img.example.com/', 'User-Agent': 'fixture-media-ua' },
    });
    await expect(bundled.source.getCoverHeaders(IMAGE)).resolves.toEqual({
      Referer: 'https://img.example.com/',
      'User-Agent': 'fixture-media-ua',
      Cookie: JAR_COOKIE,
    });
    expect(bundled.cookieHeader).toHaveBeenCalledWith(IMAGE);

    // The jar is the source's own: another bundled source never sees this cookie.
    const other = bundledSource('another_reader', { jar: 'session=other' });
    const otherHeaders = await other.source.getCoverHeaders(IMAGE);
    expect(otherHeaders.Cookie).toBe('session=other');
    expect(JSON.stringify(otherHeaders)).not.toContain(JAR_COOKIE);

    // The same rule must hold on the reader's own header call
    // (`getChapterImageHeaders`), which is what `OnlineReaderRoute` feeds the pipeline.
    // There the source script contributes no headers, so the jar cookie is the only entry.
    const readerHeaders = await bundled.source.getChapterImageHeaders(`book${'\u0001'}ep`, [IMAGE]);
    expect(readerHeaders[IMAGE]).toEqual({ Cookie: JAR_COOKIE });
    expect(lowerKeys(readerHeaders[IMAGE]!)).not.toContain(MEDIA_SCOPE_HEADER.toLowerCase());
  });

  it('(b) never overwrites a caller-supplied Cookie (case-insensitive)', async () => {
    const bundled = bundledSource('bundled_reader', {
      jar: JAR_COOKIE,
      thumbnailHeaders: { cookie: 'explicit=1', Referer: 'https://img.example.com/' },
    });
    const headers = await bundled.source.getCoverHeaders(IMAGE);
    expect(headers).toEqual({ cookie: 'explicit=1', Referer: 'https://img.example.com/' });
    expect(lowerKeys(headers).filter((key) => key === 'cookie')).toHaveLength(1);
  });

  it('(c) never adds the imported media scope header to a repository source', async () => {
    const bundled = bundledSource('bundled_reader', {
      jar: JAR_COOKIE,
      thumbnailHeaders: { Referer: 'https://img.example.com/' },
    });
    const headers = await bundled.source.getCoverHeaders(IMAGE);
    expect(lowerKeys(headers)).not.toContain(MEDIA_SCOPE_HEADER.toLowerCase());
  });

  it('(d) keeps imported-source behaviour: scope header present and cookie re-added', async () => {
    const scope = importedRuntimeKey('fixture');
    const imported = bundledSource(scope, {
      imported: true,
      jar: JAR_COOKIE,
      thumbnailHeaders: { Cookie: 'stale=1', [MEDIA_SCOPE_HEADER]: 'spoofed', Referer: 'https://img.example.com/' },
    });
    await expect(imported.source.getCoverHeaders(IMAGE)).resolves.toEqual({
      Referer: 'https://img.example.com/',
      [MEDIA_SCOPE_HEADER]: scope,
      Cookie: JAR_COOKIE,
    });
  });
});
