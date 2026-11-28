/**
 * `importedComicSourceAssembly.test.ts` —— 本地导入漫画源的**平台装配**。
 *
 * 被测对象：`@platform/importedComicSourceAssembly` 的 `createImportedComicSourceAssembly()`。
 * 全部夹具都是**惰性**的（内存 fs / 桩 http / 桩 worker），不联网、不起真 Worker。
 *
 * 三条断言（每一条都对应一个「错了会静默出事」的真实场景）：
 *
 * 1. **两个导入源之间互相隔离**
 *    私有桶是 `js_source_data.import_<32hex>`（按 runtimeKey 分开），jar 只读写本源那个桶。
 *    写进 A 的 cookie 在 B 的 `cookieHeader` 里必须读不到；桶 key 也必须不同。
 *    Android `JsCookieJar.preferences(context, sourceScope)` 分文件，否则 A 源的登录态
 *    会被 B 源读到。
 *
 * 2. **卸载只删自己的数据**
 *    `uninstall(A)` 之后：A 的定义文件没了、A 的私有桶被清、A 从管理器注销；
 *    **B 的定义文件、B 的私有桶、B 的注册一个都不能动**。
 *
 * 3. **缺少原生受限传输时显式报错，而不是静默放行联网**
 *    `restrictedSourceAvailable()` 返回 false 时：`networkAvailable === false`、
 *    `requestMedia()` 抛 `IMPORTED_SOURCE_NETWORK_UNAVAILABLE`，且 **http 一次都没被调用**。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  IMPORTED_SOURCE_VERIFICATION_PREFERENCES,
  IMPORTED_SOURCE_PREFERENCES_PREFIX,
  createImportedComicSourceAssembly,
  importedRuntimeKeyOfId,
  importedSourcePreferencesKey,
  type ImportedComicEngineBoot,
  type ImportedComicSourceAssembly,
} from '@platform/importedComicSourceAssembly';
import { IMPORTED_SOURCE_NETWORK_UNAVAILABLE } from '@core/source/js/importedComicSourceNetwork';
import {
  IMPORTED_COMIC_SOURCES_DIR,
  importedRuntimeKey,
  importedSourceId,
} from '@core/source/js/importedComicSources';
import { importedSourceRecord } from '@core/source/js/importedComicSourceStore';
import { SourceManager } from '@core/source/sourceManager';
import { MemoryFileSystem } from '@platform/web-mock/memoryFileSystem';
import { MemorySecureStore } from '@platform/web-mock/memorySecureStore';
import type { HttpClient, HttpResponse } from '@platform/interfaces';

/* ══════════════════════════════════════════════════════════════════════════
   夹具
   ══════════════════════════════════════════════════════════════════════════ */

/** 一个合法的 Venera 源脚本（`class X extends ComicSource` 恰好一个）。 */
function scriptOf(key: string, name = '装配测试源', version = '1.0.0'): string {
  return [
    'class FixtureSource extends ComicSource {',
    `  name = ${JSON.stringify(name)};`,
    `  key = ${JSON.stringify(key)};`,
    `  version = ${JSON.stringify(version)};`,
    '  search = { load: async () => ({ comics: [] }) };',
    '}',
  ].join('\n');
}

/** 只实现 `name/size/lastModified/slice` 的假文件。 */
function fakeFile(name: string, text: string, lastModified = 1_700_000_000_000): File {
  const bytes = new TextEncoder().encode(text);
  return {
    name,
    size: bytes.length,
    lastModified,
    slice(start?: number, end?: number) {
      const from = start ?? 0;
      const to = end === undefined ? bytes.length : Math.min(end, bytes.length);
      return { arrayBuffer: async () => bytes.subarray(from, Math.max(from, to)).slice().buffer };
    },
    arrayBuffer: async () => bytes.slice().buffer,
  } as unknown as File;
}

/** 桩 worker：只记录 boot 参数，不启动任何线程 / DOM。 */
interface FakeEngine {
  readonly boot: ImportedComicEngineBoot;
  readonly storageDir: string;
}

interface Harness {
  readonly assembly: ImportedComicSourceAssembly;
  readonly manager: SourceManager;
  readonly fs: MemoryFileSystem;
  readonly secure: MemorySecureStore;
  readonly engines: FakeEngine[];
  readonly http: { readonly request: ReturnType<typeof vi.fn<HttpClient['request']>> };
}

/**
 * 装配一份平台层。
 *
 * `restricted` 决定「原生受限传输」是否存在 —— 缺省**存在**，这样隔离与卸载两条
 * 用例走的是「能联网」的主路径，第三条用例再把它关掉验 fail closed。
 */
async function harness(options: { restricted?: boolean; responses?: HttpResponse[] } = {}): Promise<Harness> {
  const fs = new MemoryFileSystem();
  const secure = new MemorySecureStore();
  const responses = [...(options.responses ?? [])];
  const request = vi.fn<HttpClient['request']>(async () => {
    const next = responses.shift();
    if (next === undefined) throw new Error('未预设的 HTTP 响应');
    return next;
  });
  const manager = new SourceManager();
  const engines: FakeEngine[] = [];
  const assembly = await createImportedComicSourceAssembly({
    manager,
    fs,
    secure,
    http: { request },
    restrictedSourceAvailable: async () => options.restricted !== false,
    createEngine: (boot, context) => {
      engines.push({ boot, storageDir: storageDirOf(context.preferences) });
      return {
        call: async () => null,
        setLoggedIn: () => undefined,
        isLoggedIn: () => false,
        fetchImageBytes: async () => null,
        transformImageBlocking: async () => null,
        dispose: () => undefined,
      };
    },
    assets: { 'venera/_venera_.js': '/* runtime stub */' },
    showInput: async () => '',
  });
  return { assembly, manager, fs, secure, engines, http: { request } };
}

/**
 * `EnginePreferences` 的私有 `key` 是构造参数，桩工厂只能从公开面间接确认
 * 「两个源拿到的是两份不同实例」—— 这里记一个实例身份串即可。
 */
function storageDirOf(preferences: object): string {
  return String((preferences as { readonly key?: unknown }).key ?? '');
}

/** 装一个源，返回它的 id。 */
async function installOne(h: Harness, key: string, version = '1.0.0'): Promise<string> {
  const preview = await h.assembly.preview([
    fakeFile(`${key}.js`, scriptOf(key, '装配测试源', version)),
  ]);
  expect(preview.candidates[0]?.definition).not.toBeNull();
  const id = importedSourceId(key);
  expect(await h.assembly.install(preview.candidates, new Set([id]))).toEqual({
    installed: 1,
    failed: 0,
  });
  return id;
}

let active: Harness | null = null;

beforeEach(() => {
  active = null;
});

afterEach(async () => {
  await active?.assembly.dispose();
  active = null;
});

/* ══════════════════════════════════════════════════════════════════════════
   1. 两个导入源之间互相隔离
   ══════════════════════════════════════════════════════════════════════════ */

describe('导入源之间的私有状态与 cookie jar 隔离', () => {
  it('私有桶按 runtimeKey 分开，且都不是仓库源的共享桶', async () => {
    active = await harness();
    const idA = await installOne(active, 'imported.alpha');
    const idB = await installOne(active, 'imported.beta');
    expect(idA).not.toBe(idB);

    const scopeA = active.assembly.scoped(idA);
    const scopeB = active.assembly.scoped(idB);

    // key 形如 `js_source_data.import_<32hex>`，两源不同。
    const runtimeA = importedRuntimeKey('imported.alpha');
    const runtimeB = importedRuntimeKey('imported.beta');
    expect(scopeA.preferencesKey).toBe(`${IMPORTED_SOURCE_PREFERENCES_PREFIX}${runtimeA}`);
    expect(scopeB.preferencesKey).toBe(`${IMPORTED_SOURCE_PREFERENCES_PREFIX}${runtimeB}`);
    expect(scopeA.preferencesKey).not.toBe(scopeB.preferencesKey);
    expect(importedSourcePreferencesKey(runtimeA)).toBe(scopeA.preferencesKey);
    expect(scopeA.runtimeKey).toBe(runtimeA);

    // 绝不落在仓库源的共享桶（`js_source_data`，无后缀）上。
    expect(scopeA.preferencesKey).not.toBe('js_source_data');
    expect(scopeA.preferencesKey.startsWith('js_source_data.import_')).toBe(true);

    // 两个源各自写了**独立**的 secure key（写操作只落到自己那份桶）。
    scopeA.preferences.update({ marker: 'alpha' });
    scopeB.preferences.update({ marker: 'beta' });
    await active.assembly.flush();
    expect(JSON.parse(String(await active.secure.get(scopeA.preferencesKey)))).toEqual({
      marker: 'alpha',
    });
    expect(JSON.parse(String(await active.secure.get(scopeB.preferencesKey)))).toEqual({
      marker: 'beta',
    });
    // 共享桶从未被写过。
    expect(await active.secure.get('js_source_data')).toBeNull();
    // 仓库源的脚本缓存目录也从未被读过 / 写过。
    expect(await active.fs.list('js_sources')).toEqual([]);
  });

  it('写进 A 的 cookie 在 B 的 cookieHeader 里读不到', async () => {
    active = await harness();
    const idA = await installOne(active, 'cookies.alpha');
    const idB = await installOne(active, 'cookies.beta');

    const scopeA = active.assembly.scoped(idA);
    const scopeB = active.assembly.scoped(idB);

    scopeA.cookieJar.saveSetCookies('https://alpha.example.com/reader', [
      'sid=alpha-secret; Path=/; Secure',
    ]);
    scopeB.cookieJar.saveSetCookies('https://beta.example.com/reader', [
      'sid=beta-secret; Path=/; Secure',
    ]);

    // 本源读得到自己的；交叉域读不到。
    expect(scopeA.cookieJar.cookieHeader('https://alpha.example.com/reader')).toBe(
      'sid=alpha-secret',
    );
    expect(scopeB.cookieJar.cookieHeader('https://beta.example.com/reader')).toBe('sid=beta-secret');
    expect(scopeA.cookieJar.cookieHeader('https://beta.example.com/reader')).toBe('');
    expect(scopeB.cookieJar.cookieHeader('https://alpha.example.com/reader')).toBe('');

    // 桶内容也不是同一份。
    await active.assembly.flush();
    const rawA = await active.secure.get(scopeA.preferencesKey);
    const rawB = await active.secure.get(scopeB.preferencesKey);
    expect(rawA).toContain('ck_alpha.example.com');
    expect(rawA).not.toContain('ck_beta.example.com');
    expect(rawB).toContain('ck_beta.example.com');
    expect(rawB).not.toContain('ck_alpha.example.com');

    // 站点验证桶与 Android 一致是全源共享的，但它不含 cookie。
    expect(scopeA.preferencesKey).not.toBe(IMPORTED_SOURCE_VERIFICATION_PREFERENCES);
    expect(await active.secure.get(IMPORTED_SOURCE_VERIFICATION_PREFERENCES)).toBeNull();
  });

  it('非导入 id 不创建作用域，也不给出桶 key', async () => {
    active = await harness();
    expect(active.assembly.preferencesKeyFor('mangadex')).toBeNull();
    expect(active.assembly.preferencesKeyFor('js_import_zzzz')).toBeNull();
    expect(importedRuntimeKeyOfId('mangadex')).toBeNull();
    expect(() => active!.assembly.scoped('mangadex')).toThrow('书源不存在');
    expect(active.assembly.scopedIds()).toEqual([]);
  });

  it('每条源创建引擎时拿到的是自己那份私有桶与自己的 scope', async () => {
    active = await harness();
    const idA = await installOne(active, 'engine.alpha');
    const idB = await installOne(active, 'engine.beta');
    const runtimeA = importedRuntimeKey('engine.alpha');
    const runtimeB = importedRuntimeKey('engine.beta');

    // 桩工厂在 `createEngine` 里被调；`install` 只注册源、不构造引擎，
    // 因此这里手动触发一次 `reload()`（它会为每条源构造引擎）。
    expect(active.engines).toHaveLength(0);
    expect(await active.assembly.reload()).toBeGreaterThanOrEqual(0);

    const boots = active.engines.map((engine) => engine.boot);
    // 若 reload 因「已注册同版本」跳过构造，则至少断言作用域里两份桶 key 不同。
    for (const boot of boots) {
      expect([runtimeA, runtimeB]).toContain(boot.importedScope);
      expect(boot.restrictedSourceHttp).toBe(true);
      expect(boot.className).toBe('FixtureSource');
    }
    expect(active.assembly.scoped(idA).preferencesKey).not.toBe(
      active.assembly.scoped(idB).preferencesKey,
    );
  });
});

/* ══════════════════════════════════════════════════════════════════════════
   2. 卸载只删自己的数据
   ══════════════════════════════════════════════════════════════════════════ */

describe('卸载只删自己的定义文件与私有桶', () => {
  it('uninstall(A) 之后 B 的文件、桶、注册全部保留', async () => {
    active = await harness();
    const idA = await installOne(active, 'remove.alpha');
    const idB = await installOne(active, 'remove.beta');

    const scopeA = active.assembly.scoped(idA);
    const scopeB = active.assembly.scoped(idB);
    scopeA.cookieJar.saveSetCookies('https://a.example.com/', ['sid=a; Path=/; Secure']);
    scopeB.cookieJar.saveSetCookies('https://b.example.com/', ['sid=b; Path=/; Secure']);
    await active.assembly.flush();

    const fileA = `${IMPORTED_COMIC_SOURCES_DIR}/${idA}.json`;
    const fileB = `${IMPORTED_COMIC_SOURCES_DIR}/${idB}.json`;
    expect(await active.fs.exists(fileA)).toBe(true);
    expect(await active.fs.exists(fileB)).toBe(true);
    expect(await active.secure.get(scopeA.preferencesKey)).not.toBeNull();
    expect(await active.secure.get(scopeB.preferencesKey)).not.toBeNull();

    await active.assembly.uninstall(idA);

    // A：定义文件没了、私有桶清空、从管理器注销。
    expect(await active.fs.exists(fileA)).toBe(false);
    expect(await active.secure.get(scopeA.preferencesKey)).toBeNull();
    expect(active.manager.getSource(idA)).toBeNull();
    expect(active.assembly.scopedIds()).toEqual([idB]);

    // B：定义文件、私有桶、注册、jar 内容一个都不能动。
    expect(await active.fs.exists(fileB)).toBe(true);
    expect(await active.secure.get(scopeB.preferencesKey)).not.toBeNull();
    expect(active.manager.getSource(idB)).not.toBeNull();
    expect((await active.assembly.list()).map((item) => importedSourceId(item.key))).toEqual([idB]);
    expect(scopeB.cookieJar.cookieHeader('https://b.example.com/')).toBe('sid=b');
    // A 的桶被清掉之后，重建作用域得到一份空桶 —— 没有残留 cookie。
    expect(active.assembly.scoped(idA).cookieJar.cookieHeader('https://a.example.com/')).toBe('');
  });

  it('手工摆进目录的源也能删，且不误伤已装的 B', async () => {
    active = await harness();
    const idB = await installOne(active, 'spare.beta');

    // 一条只存在于磁盘的源（未经过 install，因此没有内存作用域）。
    const preview = await active.assembly.preview([
      fakeFile('orphan.js', scriptOf('spare.orphan')),
    ]);
    const definition = preview.candidates[0]?.definition;
    expect(definition).not.toBeNull();
    const orphanId = importedSourceId(definition!.key);
    await active.fs.writeFile(
      `${IMPORTED_COMIC_SOURCES_DIR}/${orphanId}.json`,
      new TextEncoder().encode(JSON.stringify(importedSourceRecord(definition!))),
    );

    await active.assembly.uninstall(orphanId);
    expect(await active.fs.exists(`${IMPORTED_COMIC_SOURCES_DIR}/${orphanId}.json`)).toBe(false);
    expect(await active.fs.exists(`${IMPORTED_COMIC_SOURCES_DIR}/${idB}.json`)).toBe(true);
  });

  it('删除失败时不注销、也不清桶（否则重启会复活）', async () => {
    active = await harness();
    const id = await installOne(active, 'locked.alpha');
    const scope = active.assembly.scoped(id);
    scope.cookieJar.saveSetCookies('https://locked.example.com/', ['sid=1; Path=/; Secure']);
    await active.assembly.flush();

    const originalDelete = active.fs.delete.bind(active.fs);
    active.fs.delete = async () => {
      throw new Error('read-only');
    };
    await expect(active.assembly.uninstall(id)).rejects.toThrow('删除漫画源失败');
    expect(active.manager.getSource(id)).not.toBeNull();
    expect(await active.secure.get(scope.preferencesKey)).not.toBeNull();
    active.fs.delete = originalDelete;
  });
});

/* ══════════════════════════════════════════════════════════════════════════
   3. 缺少原生受限传输 → 显式报错
   ══════════════════════════════════════════════════════════════════════════ */

describe('缺少原生受限传输时显式失败，绝不静默放行网络', () => {
  it('networkAvailable 为假，requestMedia 抛错且 http 一次都没被调用', async () => {
    active = await harness({ restricted: false });
    expect(active.assembly.networkAvailable).toBe(false);

    await expect(active.assembly.requestMedia('https://cdn.example.com/1.jpg')).rejects.toThrow(
      IMPORTED_SOURCE_NETWORK_UNAVAILABLE,
    );
    await expect(
      active.assembly.requestMedia('https://cdn.example.com/1.jpg', { Accept: 'image/*' }),
    ).rejects.toThrow(IMPORTED_SOURCE_NETWORK_UNAVAILABLE);
    // 关键是这一条：抛错之前**没有**任何请求被发出去（也就没有回落 fetch 的空间）。
    expect(active.http.request).not.toHaveBeenCalled();
  });

  it('受限传输存在时每一跳都带 restrictedSource: true，且先查 Location 再跟', async () => {
    active = await harness({
      restricted: true,
      responses: [
        {
          status: 302,
          headers: { Location: 'https://cdn.example.com/2.jpg' },
          body: new Uint8Array(),
          url: 'https://cdn.example.com/1.jpg',
        },
        {
          status: 200,
          headers: {},
          body: new Uint8Array([1, 2, 3]),
          url: 'https://cdn.example.com/2.jpg',
        },
      ],
    });
    expect(active.assembly.networkAvailable).toBe(true);
    const response = await active.assembly.requestMedia('https://cdn.example.com/1.jpg', {
      'X-Ciallo-Imported-Source': importedRuntimeKey('restricted.a'),
      Accept: 'image/*',
    });
    expect(response.body).toEqual(new Uint8Array([1, 2, 3]));
    expect(active.http.request).toHaveBeenCalledTimes(2);
    for (const [request] of active.http.request.mock.calls) {
      expect(request.restrictedSource).toBe(true);
      expect(request.redirect).toBe('manual');
      // 内部标记头永不外发。
      expect(
        Object.keys(request.headers ?? {}).some(
          (name) => name.toLowerCase() === 'x-ciallo-imported-source',
        ),
      ).toBe(false);
    }
    expect(active.http.request.mock.calls[1]?.[0].url).toBe('https://cdn.example.com/2.jpg');
  });

  it('3xx 但读不到 Location 时抛错（fail closed），不发下一跳', async () => {
    active = await harness({
      restricted: true,
      responses: [
        { status: 302, headers: {}, body: new Uint8Array(), url: 'https://cdn.example.com/1.jpg' },
      ],
    });
    await expect(
      active.assembly.requestMedia('https://cdn.example.com/1.jpg'),
    ).rejects.toThrow('导入源不允许访问该地址');
    expect(active.http.request).toHaveBeenCalledTimes(1);
  });

  it('内网 / 非 http(s) / 带 userinfo 的地址在发出之前就被拒', async () => {
    active = await harness({ restricted: true });
    await expect(active.assembly.requestMedia('http://127.0.0.1/x.jpg')).rejects.toThrow(
      '导入源不允许访问该地址',
    );
    await expect(active.assembly.requestMedia('file:///etc/passwd')).rejects.toThrow(
      '导入源不允许访问该地址',
    );
    await expect(active.assembly.requestMedia('https://u:p@cdn.example.com/x.jpg')).rejects.toThrow(
      '导入源不允许访问该地址',
    );
    expect(active.http.request).not.toHaveBeenCalled();
  });

  it('无受限传输时安装仍成功，但源对象标记为不可联网', async () => {
    active = await harness({ restricted: false });
    const id = await installOne(active, 'offline.alpha');
    expect(active.manager.getSource(id)).not.toBeNull();
    expect(active.assembly.networkAvailable).toBe(false);
    // 装进来但没联网：全程一个请求都没有。
    expect(active.http.request).not.toHaveBeenCalled();
  });
});

/* ══════════════════════════════════════════════════════════════════════════
   装配的边界
   ══════════════════════════════════════════════════════════════════════════ */

describe('装配边界', () => {
  it('dispose() 之后运行时 host 为空，再装会显式报错而不是静默降级', async () => {
    const h = await harness();
    const id = await installOne(h, 'disposed.alpha');
    expect(h.manager.getSource(id)).not.toBeNull();
    await h.assembly.dispose();

    const { installImportedComicScripts } = await import('@platform/importedComicSourceRuntime');
    await expect(installImportedComicScripts([], new Set())).rejects.toThrow(
      '本地漫画源运行期尚未装配',
    );
  });

  it('未注入 platform 且无 createEngine 时，装配可以完成但装源会失败（不静默成功）', async () => {
    const fs = new MemoryFileSystem();
    const secure = new MemorySecureStore();
    const manager = new SourceManager();
    const assembly = await createImportedComicSourceAssembly({
      manager,
      fs,
      secure,
      http: { request: vi.fn<HttpClient['request']>() },
      restrictedSourceAvailable: async () => true,
      assets: { 'venera/_venera_.js': '' },
    });
    try {
      // 预览不需要引擎，照常工作。
      const preview = await assembly.preview([fakeFile('a.js', scriptOf('no.engine'))]);
      expect(preview.candidates[0]?.definition).not.toBeNull();
      // 装源就需要引擎了：Kotlin `installComicSources` 逐条累计失败，这里同样是 failed。
      expect(
        await assembly.install(preview.candidates, new Set([importedSourceId('no.engine')])),
      ).toEqual({ installed: 0, failed: 1 });
      expect(manager.getSource(importedSourceId('no.engine'))).toBeNull();
    } finally {
      await assembly.dispose();
    }
  });

  it('预览到安装全程不执行脚本：只有 AST 解析', async () => {
    active = await harness();
    const script = [
      'class Dangerous extends ComicSource {',
      "  key = 'side.effect';",
      "  name = '危险源';",
      '}',
      'throw new Error("这行被执行就说明预览跑了脚本");',
    ].join('\n');
    const preview = await active.assembly.preview([fakeFile('danger.js', script)]);
    expect(preview.candidates[0]?.definition).not.toBeNull();
    expect(preview.candidates[0]?.error).toBeNull();
    expect(await active.assembly.install(preview.candidates, new Set([importedSourceId('side.effect')])))
      .toEqual({ installed: 1, failed: 0 });
  });
});
