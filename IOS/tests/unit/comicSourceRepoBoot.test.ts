import { describe, expect, it } from 'vitest';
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

function makePlatform(record: string[]) {
  const platform = { ...createWebMockPlatform(), fs: new MemoryFileSystem(), secure: new MemorySecureStore() };
  const index = JSON.stringify([
    { key: 'copy_manga', name: '拷贝漫画', fileName: 'copy_manga.js', version: '1.4.3' },
    { key: 'manwaba', name: '漫蛙吧', fileName: 'manwaba.js', version: '1.0.0' },
  ]);
  platform.http = {
    async request(request) {
      record.push(request.url);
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
