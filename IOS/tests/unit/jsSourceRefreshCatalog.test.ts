import { describe, expect, it, vi } from 'vitest';
import { SourceManager } from '@core/source/sourceManager';
import type { ImportedSourceDefinition } from '@core/source/js/importedComicSources';
import { installAppJsSources } from '@platform/jsSourceAssembly';
import { createWebMockPlatform } from '@platform/web-mock';
import { MemoryFileSystem } from '@platform/web-mock/memoryFileSystem';
import { MemorySecureStore } from '@platform/web-mock/memorySecureStore';

/**
 * `service.refresh` must reconcile the registered catalog exactly like Android
 * `SourceViewModel.refreshJsSources`: successful install IDs remove stale
 * repository JS sources, while local imports and bundled local extras survive.
 * A failed install must preserve every existing source.
 */
function fakeScript(key: string): string {
  const body = `class Demo_${key} extends ComicSource {\n  static name = '${key}';\n}\n`;
  return body + `// ${'x'.repeat(1200)}\n`;
}

function makePlatform(state: {
  index: string;
  offline: boolean;
  assets?: Record<string, string>;
  scripts?: Record<string, string>;
}) {
  const platform = { ...createWebMockPlatform(), fs: new MemoryFileSystem(), secure: new MemorySecureStore() };
  platform.http = {
    async request(request) {
      if (request.url.startsWith('/')) {
        const asset = state.assets?.[request.url.slice(1)];
        if (asset !== undefined) {
          return { url: request.url, status: 200, headers: {}, body: new TextEncoder().encode(asset) };
        }
        // No bundled repository or usable js_extra scripts in this regression.
        return { url: request.url, status: 200, headers: {}, body: new TextEncoder().encode('// asset\n'.repeat(40)) };
      }
      const script = state.scripts?.[request.url.slice(request.url.lastIndexOf('/') + 1)];
      if (state.offline || (request.url.includes('venera-configs') && request.url.endsWith('index.json'))) {
        if (state.offline) throw new Error('offline');
        return { url: request.url, status: 200, headers: {}, body: new TextEncoder().encode(state.index) };
      }
      if (script !== undefined) {
        return { url: request.url, status: 200, headers: {}, body: new TextEncoder().encode(script) };
      }
      return { url: request.url, status: 404, headers: {}, body: new Uint8Array() };
    },
  };
  return platform;
}

const importedDefinition: ImportedSourceDefinition = {
  key: 'local.demo',
  name: '本地示例源',
  version: '1.0.0',
  className: 'LocalDemo',
  script: fakeScript('local_demo'),
  hasAccount: false,
  hasSearch: true,
};

describe('JS 源仓库刷新：只移除成功列表中缺失的仓库源', () => {
  it('首启包内 seed 健康时后台刷新远端目录，新增 key 真正被应用', async () => {
    const bundledIndex = JSON.stringify([
      { key: 'copy_manga', name: '拷贝漫画', fileName: 'copy_manga.js', version: '1.4.3' },
      { key: 'manwaba', name: '漫蛙吧', fileName: 'manwaba.js', version: '1.0.0' },
    ]);
    const requests: string[] = [];
    const state = {
      index: JSON.stringify([
        { key: 'copy_manga', name: '拷贝漫画', fileName: 'copy_manga.js', version: '1.4.3' },
        { key: 'manwaba', name: '漫蛙吧', fileName: 'manwaba.js', version: '1.0.0' },
        { key: 'remote_only', name: '远端新增源', fileName: 'remote_only.js', version: '9.9.9' },
      ]),
      offline: false,
      assets: {
        'js_repo/index.json': bundledIndex,
        'js_repo/copy_manga.js': fakeScript('copy_manga'),
        'js_repo/manwaba.js': fakeScript('manwaba'),
      },
      scripts: {
        'copy_manga.js': fakeScript('copy_manga'),
        'manwaba.js': fakeScript('manwaba'),
        'remote_only.js': fakeScript('remote_only'),
      },
    };
    const platform = makePlatform(state);
    const request = platform.http.request.bind(platform.http);
    platform.http.request = (input) => { requests.push(input.url); return request(input); };
    const manager = new SourceManager();
    const ids = () => manager.allSources.value.map((source) => source.id);

    await installAppJsSources(manager, platform);
    // Offline catalog is already usable at return; network refresh is background.
    expect(ids()).toEqual(expect.arrayContaining(['js_copy_manga', 'js_manwaba']));
    expect(ids()).not.toContain('js_remote_only');

    // The best-effort startup refresh applies the actual new remote key.
    await vi.waitFor(() => expect(ids()).toContain('js_remote_only'));
    expect(requests.some((url) => url.includes('venera-configs'))).toBe(true);
  });

  it('刷新成功后移除远端已删源，保留本地导入与包内源；刷新失败时全部保留', async () => {
    const state = {
      index: JSON.stringify([
        { key: 'copy_manga', name: '拷贝漫画', fileName: 'copy_manga.js', version: '1.4.3' },
        { key: 'manwaba', name: '漫蛙吧', fileName: 'manwaba.js', version: '1.0.0' },
      ]),
      offline: false,
      scripts: {
        'copy_manga.js': fakeScript('copy_manga'),
        'manwaba.js': fakeScript('manwaba'),
      },
    };
    const manager = new SourceManager();
    const service = await installAppJsSources(manager, makePlatform(state));
    const ids = () => manager.allSources.value.map((source) => source.id);
    expect(ids()).toEqual(expect.arrayContaining(['js_copy_manga', 'js_manwaba']));

    const imported = service.createImportedSource(importedDefinition);
    await manager.registerSource(imported);

    // The upstream catalog drops `manwaba`; the refresh must unregister it but
    // never touch the user-imported source.
    state.index = JSON.stringify([
      { key: 'copy_manga', name: '拷贝漫画', fileName: 'copy_manga.js', version: '1.4.3' },
    ]);
    await service.refresh();
    expect(ids()).toContain('js_copy_manga');
    expect(ids()).not.toContain('js_manwaba');
    expect(ids()).toContain(imported.id);

    // A failed install leaves the successful catalog untouched.
    state.offline = true;
    await expect(service.refresh()).rejects.toThrow('源仓库更新失败');
    expect(ids()).toContain('js_copy_manga');
    expect(ids()).toContain(imported.id);
  });
});
