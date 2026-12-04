import { describe, expect, it } from 'vitest';
import { JsSourceRepo } from '@core/source/js/jsSourceRepo';
import { SourceManager } from '@core/source/sourceManager';
import { installAppJsSources } from '@platform/jsSourceAssembly';
import { createWebMockPlatform } from '@platform/web-mock';
import { MemoryFileSystem } from '@platform/web-mock/memoryFileSystem';
import { MemorySecureStore } from '@platform/web-mock/memorySecureStore';

/**
 * 「漫画源全部接上」的回归门禁。
 *
 * 背景：`installAppJsSources` 曾经把远端仓库安装收窄成
 * `if (getPlatformKind() === 'ios-native' && needsRepair()) refresh()`。
 * 于是 **web 预览永远不装 venera-configs 仓库**，只剩 6 个内置 `js_extra` 源，
 * 远端 16 个漫画源（拷贝漫画 / 漫蛙吧 / comick …）一个都不出现。
 * 实测证据：浏览器里 `fetch(index.json)` 是 200 + CORS 放行 + 33 条，
 * 也就是说不是网络问题，纯粹是那行平台把关。
 *
 * 本文件钉住三件事：
 *   ① 空缓存的 web 平台也会去**拉远端 index.json**（Android 同款条件）；
 *   ② 拉到的源真的注册进了 `SourceManager`（不是只写文件）；
 *   ③ 缓存完好时**不再**重复拉取（不制造每次启动的流量）。
 *
 * 全程离线：`platform.http.request` 是桩，只为 index 与脚本返回固定内容。
 */

const REPO_INDEX_URL = 'https://raw.githubusercontent.com/venera-app/venera-configs/main/index.json';

/** `validScript` 要求 ≥1024 字符且不以 `<` 开头；这是能过校验的最小脚本。 */
function fakeScript(key: string): string {
  const body = `class Demo_${key} extends ComicSource {\n  static name = '${key}';\n  async getChapters(id) { return []; }\n}\n`;
  return body + `// ${'x'.repeat(1200)}\n`;
}

/** 包内离线仓库：故意只用两条，但索引与远端索引不同，足以复现覆盖问题。 */
const BUNDLED_INDEX = JSON.stringify([
  { key: 'copy_manga', name: '拷贝漫画', fileName: 'copy_manga.js', version: '1.4.3' },
  { key: 'manwaba', name: '漫蛙吧', fileName: 'manwaba.js', version: '1.0.2' },
]);
const BUNDLED_ASSETS: Record<string, string> = {
  'js_repo/index.json': BUNDLED_INDEX,
  'js_repo/copy_manga.js': fakeScript('copy_manga'),
  'js_repo/manwaba.js': fakeScript('manwaba'),
};

interface MakePlatformOptions {
  /** 覆盖 `/js_repo/...` 等包内资源；未覆盖的仍返回占位文本。 */
  readonly assets?: Record<string, string>;
  /** 远端请求直接失败，用来验证离线首启。 */
  readonly offline?: boolean;
}

function makePlatform(record: string[], options: MakePlatformOptions = {}) {
  const platform = { ...createWebMockPlatform(), fs: new MemoryFileSystem(), secure: new MemorySecureStore() };
  const index = JSON.stringify([
    { key: 'copy_manga', name: '拷贝漫画', fileName: 'copy_manga.js', version: '1.4.3' },
    { key: 'manwaba', name: '漫蛙吧', fileName: 'manwaba.js', version: '1.0.0' },
  ]);
  platform.http = {
    async request(request) {
      record.push(request.url);
      const asset = request.url.startsWith('/') ? options.assets?.[request.url.slice(1)] : undefined;
      if (asset !== undefined) {
        return { url: request.url, status: 200, headers: {}, body: new TextEncoder().encode(asset) };
      }
      if (options.offline && !request.url.startsWith('/')) throw new Error('offline test: network disabled');
      if (request.url === REPO_INDEX_URL) {
        return { url: request.url, status: 200, headers: {}, body: new TextEncoder().encode(index) };
      }
      if (request.url.endsWith('/copy_manga.js')) {
        return { url: request.url, status: 200, headers: {}, body: new TextEncoder().encode(fakeScript('copy_manga')) };
      }
      if (request.url.endsWith('/manwaba.js')) {
        return { url: request.url, status: 200, headers: {}, body: new TextEncoder().encode(fakeScript('manwaba')) };
      }
      // 前端资源（js_safety / venera / js_extra）：给一段可用占位，长度不重要。
      return { url: request.url, status: 200, headers: {}, body: new TextEncoder().encode('// asset\n'.repeat(40)) };
    },
  };
  return platform;
}

describe('漫画源装配：远端 venera 仓库在所有平台都装', () => {
  it('空缓存的 web 平台会拉 index.json，并把远端源注册进 SourceManager', async () => {
    const record: string[] = [];
    const platform = makePlatform(record);
    const manager = new SourceManager();

    await installAppJsSources(manager, platform);

    // ① 真的去拉了仓库索引（这就是 web 上原本缺失的那一步）。
    expect(record).toContain(REPO_INDEX_URL);
    // ② 远端脚本被下载，源进入管理器。
    expect(record.some((url) => url.endsWith('/copy_manga.js'))).toBe(true);
    const ids = manager.allSources.value.map((source) => source.id);
    expect(ids).toContain('js_copy_manga');
    expect(ids).toContain('js_manwaba');
    // ③ 索引落盘，后续启动不再重复拉取。
    expect(await platform.fs.readFile('js_sources/index.json')).not.toHaveLength(0);
  });

  it('缓存完好时不再重复拉 index.json（省流量、也不覆盖用户改动）', async () => {
    const record: string[] = [];
    const platform = makePlatform(record);
    const manager = new SourceManager();

    await installAppJsSources(manager, platform);
    const firstIndexCalls = record.filter((url) => url === REPO_INDEX_URL).length;
    expect(firstIndexCalls).toBe(1);

    // 第二次启动：同一份 fs / secure（缓存与 patch_version 都在），不应再拉。
    const second: string[] = [];
    const again = makePlatform(second);
    again.fs = platform.fs;
    again.secure = platform.secure;
    await installAppJsSources(new SourceManager(), again);
    expect(second.filter((url) => url === REPO_INDEX_URL)).toHaveLength(0);
  });
});

describe('包内仓库只是兜底：冷启动不覆盖健康的远端缓存', () => {
  it('远端缓存新增 key 后，重启时仍保留远端索引与脚本', async () => {
    const first: string[] = [];
    const platform = makePlatform(first);
    await installAppJsSources(new SourceManager(), platform);

    // 模拟远端仓库新增一个包内没有的 key（也可看作便携/书签新增定义）。
    const catalog = JSON.parse(new TextDecoder().decode(await platform.fs.readFile('js_sources/index.json'))) as Array<Record<string, unknown>>;
    catalog.push({ key: 'remote_only', name: '远端新增源', fileName: 'remote_only.js', version: '9.9.9' });
    const before = JSON.stringify(catalog);
    await platform.fs.writeFile('js_sources/remote_only.js', new TextEncoder().encode(JsSourceRepo.RAW_CACHE_PREFIX + fakeScript('remote_only')));
    await platform.fs.writeFile('js_sources/index.json', new TextEncoder().encode(before));
    const manwabaBefore = new TextDecoder().decode(await platform.fs.readFile('js_sources/manwaba.js'));

    // 重启：包内 index.json 与 16 条脚本这次真的可用（旧实现会在这里整份覆盖）。
    const second: string[] = [];
    const again = makePlatform(second, { assets: BUNDLED_ASSETS });
    again.fs = platform.fs;
    again.secure = platform.secure;
    const manager = new SourceManager();
    await installAppJsSources(manager, again);

    expect(new TextDecoder().decode(await again.fs.readFile('js_sources/index.json'))).toBe(before);
    expect(new TextDecoder().decode(await again.fs.readFile('js_sources/manwaba.js'))).toBe(manwabaBefore);
    expect(second).not.toContain(REPO_INDEX_URL);
    expect(manager.allSources.value.map((source) => source.id)).toContain('js_remote_only');
  });

  it('空缓存且网络不可用时，直接离线装配包内源', async () => {
    const record: string[] = [];
    const platform = makePlatform(record, { assets: BUNDLED_ASSETS, offline: true });
    const manager = new SourceManager();

    await installAppJsSources(manager, platform);

    expect(record).not.toContain(REPO_INDEX_URL);
    const ids = manager.allSources.value.map((source) => source.id);
    expect(ids).toContain('js_copy_manga');
    expect(ids).toContain('js_manwaba');
    const catalog = JSON.parse(new TextDecoder().decode(await platform.fs.readFile('js_sources/index.json'))) as Array<{ key: string }>;
    expect(catalog.map((row) => row.key)).toEqual(['copy_manga', 'manwaba']);
    expect(new TextDecoder().decode(await platform.fs.readFile('js_sources/copy_manga.js')).startsWith(JsSourceRepo.RAW_CACHE_PREFIX)).toBe(true);
  });

  it('部分脚本缺失时只补缺，不覆盖健康的远端脚本，也不丢远端 key', async () => {
    const first: string[] = [];
    const platform = makePlatform(first);
    await installAppJsSources(new SourceManager(), platform);

    const catalog = JSON.parse(new TextDecoder().decode(await platform.fs.readFile('js_sources/index.json'))) as Array<Record<string, unknown>>;
    catalog.push({ key: 'remote_only', name: '远端新增源', fileName: 'remote_only.js', version: '9.9.9' });
    const before = JSON.stringify(catalog);
    const remoteManwaba = JsSourceRepo.RAW_CACHE_PREFIX + fakeScript('manwaba_remote');
    await platform.fs.writeFile('js_sources/remote_only.js', new TextEncoder().encode(JsSourceRepo.RAW_CACHE_PREFIX + fakeScript('remote_only')));
    await platform.fs.writeFile('js_sources/manwaba.js', new TextEncoder().encode(remoteManwaba));
    await platform.fs.writeFile('js_sources/index.json', new TextEncoder().encode(before));
    await platform.fs.delete('js_sources/copy_manga.js');

    const second: string[] = [];
    const again = makePlatform(second, { assets: BUNDLED_ASSETS });
    again.fs = platform.fs;
    again.secure = platform.secure;
    const manager = new SourceManager();
    await installAppJsSources(manager, again);

    // 远端索引原样保留；缺失的 copy_manga 从包内补齐；健康的 manwaba 不被旧包覆盖。
    expect(new TextDecoder().decode(await again.fs.readFile('js_sources/index.json'))).toBe(before);
    expect(new TextDecoder().decode(await again.fs.readFile('js_sources/manwaba.js'))).toBe(remoteManwaba);
    expect(new TextDecoder().decode(await again.fs.readFile('js_sources/copy_manga.js'))).toBe(JsSourceRepo.RAW_CACHE_PREFIX + fakeScript('copy_manga'));
    expect(second).not.toContain(REPO_INDEX_URL);
    expect(manager.allSources.value.map((source) => source.id)).toContain('js_remote_only');
  });
});
