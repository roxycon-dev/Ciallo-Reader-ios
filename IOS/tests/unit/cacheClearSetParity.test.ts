/**
 * cacheClearSetParity.test.ts —— 缓存清理**动到的目录集合**必须与 Kotlin 逐项相等。
 *
 * 这一层的错误全都是静默的：多删一个目录 → 用户的离线内容消失；少删一个 →
 * 「释放 0 B」、用户点十次也不见效。所以断言方式不是「包含」，而是
 * **集合相等**（`toEqual`），并且两侧都从 Kotlin 原文解析。
 *
 * 权威：`ui/CacheManagementScreen.kt`
 *   L86     `COVER_DIRS = listOf("comic_covers", "epub_covers", "fb2_covers", "mobi_covers", "download_covers")`
 *   L197-234 `targetsFor(key)` 的 when 表
 *   L239-255 `clearTargets` 的 temp 白名单（`ehimg/image_cache/comic_image_cache/comic_processed_v1/manga_translate_v1`）
 *   L286-293 `clearAllCache` 的六键
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import {
  CACHE_MANAGED_SUBDIRS,
  COVER_DIRS,
  ONE_TAP_CACHE_KEYS,
  clearAllCache,
  clearRow,
  clearTargets,
  targetsFor,
  type CacheFileSystemApi,
  type CacheFsNode,
  type CacheLayout,
} from '@core/cache/cacheManagement';
import { androidReference } from '../helpers/androidReference';

const KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/CacheManagementScreen.kt'),
  'utf8',
);
const BACKUP_KT = readFileSync(
  androidReference('app/src/main/java/com/example/data/BackupArchive.kt'),
  'utf8',
);
/**
 * `backupArchive.ts` 的 `OWNED_NAMES` 没有导出（那是**别人**的文件，本轮只读）。
 * 所以按源码文本解析，而不是要求对方加导出 —— 这样断言仍然锁住真实集合。
 */
const BACKUP_TS = readFileSync('src/core/backup/backupArchive.ts', 'utf8');

/** Kotlin `COVER_DIRS` 的字面量，直接从源码正则抽出（不复制粘贴）。 */
function kotlinCoverDirs(): string[] {
  const m = /private val COVER_DIRS = listOf\(([^)]+)\)/.exec(KT);
  if (m?.[1] === undefined) throw new Error('COVER_DIRS 未找到');
  return [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1] ?? '');
}

/** `backupArchive.ts` 的 `OWNED_NAMES` 字面量（源码文本解析，见文件头的说明）。 */
function tsOwnedNames(): string[] {
  const m = /const OWNED_NAMES = new Set\(\[([\s\S]*?)\]\)/.exec(BACKUP_TS);
  if (m?.[1] === undefined) throw new Error('OWNED_NAMES 未找到');
  return [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1] ?? '');
}

/** Kotlin `BackupArchive.ownedNames` 的字面量（声明跨两行，切到下一个 `private fun`）。 */
function kotlinOwnedNames(): string[] {
  const m = /private val ownedNames = setOf\(([\s\S]*?)\n\s*private fun owned\(/.exec(BACKUP_KT);
  if (m?.[1] === undefined) throw new Error('ownedNames 未找到');
  return [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1] ?? '');
}

/** Kotlin `clearAllCache` 里 `listOf(...)` 的六个键。 */
function kotlinOneTapKeys(): string[] {
  const m = /fun clearAllCache\(\)[\s\S]*?val keys = listOf\(([^)]+)\)/.exec(KT);
  if (m?.[1] === undefined) throw new Error('clearAllCache 的 keys 未找到');
  return [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1] ?? '');
}

/**
 * temp 白名单：Kotlin 有两处同样的 `setOf(...)`（L204 的 temp 目标过滤、L244 的
 * `when` 首支），只取**含 `manga_translate_v1`** 的那几块 —— 其余 `setOf(...)`
 * 是 `knownDirs` / dataDir 排除集，与本白名单无关，混进来会让断言失去意义。
 */
function kotlinTempWhitelist(): string[] {
  const found = new Set<string>();
  for (const m of KT.matchAll(/setOf\(((?:"[^"]+",?\s*)+)\)/g)) {
    const body = m[1] ?? '';
    if (!body.includes('manga_translate_v1')) continue;
    for (const x of body.matchAll(/"([^"]+)"/g)) {
      const name = x[1];
      if (name !== undefined) found.add(name);
    }
  }
  return [...found];
}

function layout(): CacheLayout {
  return {
    filesDir: 'files',
    cacheDir: 'cache',
    dataDir: 'data',
    externalCacheDirs: [],
    externalFilesDirs: [],
    externalMediaDirs: [],
  };
}

/** 惰性合成文件系统：只存在显式给出的路径。`mtime` 是所有节点的 lastModified。 */
function syntheticFs(
  seed: Readonly<Record<string, number>>,
  mtime = 1,
): CacheFileSystemApi {
  const files = new Map<string, number>();
  const dirs = new Set<string>(['files', 'cache', 'data']);
  const parentOf = (p: string): string => p.slice(0, p.lastIndexOf('/'));
  for (const [p, size] of Object.entries(seed)) {
    files.set(p, size);
    let parent = parentOf(p);
    while (parent !== '' && !dirs.has(parent)) {
      dirs.add(parent);
      parent = parentOf(parent);
    }
  }
  const nameOf = (p: string): string => p.slice(p.lastIndexOf('/') + 1);
  const stat = async (p: string): Promise<CacheFsNode | null> => {
    if (files.has(p)) {
      return {
        name: nameOf(p),
        path: p,
        isDirectory: false,
        size: files.get(p) ?? 0,
        lastModified: mtime,
      };
    }
    if (dirs.has(p)) {
      return { name: nameOf(p), path: p, isDirectory: true, size: 0, lastModified: mtime };
    }
    return null;
  };
  const childrenOf = (dir: string): string[] =>
    [...files.keys(), ...dirs].filter((p) => p.includes('/') && parentOf(p) === dir && p !== dir);
  const remove = async (p: string): Promise<void> => {
    files.delete(p);
    dirs.delete(p);
    for (const child of childrenOf(p)) await remove(child);
  };
  return {
    stat,
    listNodes: async (dir) => {
      if (!dirs.has(dir)) return [];
      const nodes = await Promise.all(childrenOf(dir).map(stat));
      return nodes.filter((n): n is CacheFsNode => n !== null);
    },
    deleteRecursively: remove,
    volumeStats: async () => null,
    packageStats: async () => null,
    packageInstallPaths: () => [],
    readFile: async (p) => new Uint8Array(files.get(p) ?? 0),
    writeFile: async (p, data) => {
      files.set(p, data.length);
    },
    exists: async (p) => files.has(p) || dirs.has(p),
    delete: async (p) => {
      files.delete(p);
      dirs.delete(p);
    },
    list: async (dir) => (dirs.has(dir) ? childrenOf(dir).map(nameOf) : []),
  };
}

describe('COVER_DIRS：五个目录（含 download_covers）', () => {
  it('与 Kotlin 原文逐项相等（不是包含关系）', () => {
    const kotlin = kotlinCoverDirs();
    expect(kotlin).toEqual([
      'comic_covers',
      'epub_covers',
      'fb2_covers',
      'mobi_covers',
      'download_covers',
    ]);
    expect([...COVER_DIRS]).toEqual(kotlin);
  });

  it('统计（covers 行）与清理（covers 目标）用的是同一份五个目录', async () => {
    const fs = syntheticFs({});
    const targets = await targetsFor(fs, layout(), 'covers');
    expect(targets).toEqual(kotlinCoverDirs().map((name) => `files/${name}`));
    // 少了 download_covers 就红：
    expect(targets).toContain('files/download_covers');
  });

  it('clearRow("covers") 真的把 download_covers 删掉', async () => {
    const fs = syntheticFs({
      'files/comic_covers/a.jpg': 10,
      'files/epub_covers/b.jpg': 20,
      'files/fb2_covers/c.jpg': 30,
      'files/mobi_covers/d.jpg': 40,
      'files/download_covers/e.bin': 50,
    });
    const result = await clearRow(fs, layout(), 'covers', 1_000_000);
    expect(result).toEqual({ kind: 'freed', freed: 150 });
    for (const name of kotlinCoverDirs()) {
      expect(await fs.stat(`files/${name}`), name).toBeNull();
    }
  });

  it('BackupArchive.ownedNames 也含 download_covers（换机后备份不丢封面）', () => {
    const kotlin = kotlinOwnedNames();
    expect(kotlin).toContain('download_covers');
    // 13 个具名目录，iOS 侧逐个相等（顺序也要一致，因为这是备份清单的书写顺序）
    expect(kotlin).toHaveLength(13);
    expect(tsOwnedNames()).toEqual(kotlin);
  });
});

describe('一键清理的六键与 temp 白名单', () => {
  it('ONE_TAP_CACHE_KEYS 与 Kotlin `val keys = listOf(…)` 逐项相等', () => {
    expect([...ONE_TAP_CACHE_KEYS]).toEqual(kotlinOneTapKeys());
    expect([...ONE_TAP_CACHE_KEYS]).toEqual([
      'ehimg',
      'image_cache',
      'comic_image_cache',
      'comic_processed',
      'external_cache',
      'temp',
    ]);
  });

  it('CACHE_MANAGED_SUBDIRS 与 Kotlin 的 temp 白名单逐项相等', () => {
    expect([...CACHE_MANAGED_SUBDIRS].sort()).toEqual(kotlinTempWhitelist().sort());
    expect([...CACHE_MANAGED_SUBDIRS].sort()).toEqual([
      'comic_image_cache',
      'comic_processed_v1',
      'ehimg',
      'image_cache',
      'manga_translate_v1',
    ]);
  });

  it('「封面」不在六键里 —— 一键清理绝不能删用户封面', () => {
    for (const key of ['covers', 'downloads', 'imports', 'comics', 'webview']) {
      expect(ONE_TAP_CACHE_KEYS).not.toContain(key);
    }
    for (const dir of kotlinCoverDirs()) {
      expect(ONE_TAP_CACHE_KEYS).not.toContain(dir);
    }
  });

  it('clearAllCache 真的不碰任何封面目录', async () => {
    const seed: Record<string, number> = { 'cache/temp/scratch.bin': 16 };
    for (const name of kotlinCoverDirs()) seed[`files/${name}/x.jpg`] = 8;
    const fs = syntheticFs(seed);
    const result = await clearAllCache(fs, layout(), 10_000_000);
    expect(result).toEqual({ kind: 'freed', freed: 16 });
    for (const name of kotlinCoverDirs()) {
      expect((await fs.stat(`files/${name}/x.jpg`))?.size, name).toBe(8);
    }
  });
});

describe('targetsFor 的 when 表：逐键目标路径', () => {
  it('每个 key 的目标与 Kotlin 的 File(...) 构造一致', async () => {
    const fs = syntheticFs({
      'cache/temp/a.bin': 1,
      'cache/share_temp/old.txt': 2,
      'cache/image_cache/i': 3,
      'files/comics_42/p1.jpg': 4,
      'files/custom_poster_1.jpg': 5,
    });
    const l = layout();
    const expectations: Array<[string, string[]]> = [
      ['ehimg', ['cache/ehimg']],
      ['image_cache', ['cache/image_cache']],
      ['comic_image_cache', ['cache/comic_image_cache']],
      ['comic_processed', ['cache/comic_processed_v1']],
      ['downloads', ['files/downloads']],
      ['imports', ['files/imports']],
      ['comics', ['files/comics_42']],
      ['book_images', [
        'files/epub_images',
        'files/mobi_images',
        'files/fb2_images',
        'files/docx_images',
      ]],
      ['sources', ['files/js_sources', 'files/novel_reader_backup.json']],
      ['appdata', ['data/databases', 'data/shared_prefs', 'data/no_backup']],
      ['webview', ['data/app_webview']],
      ['manga_tr_cache', ['cache/manga_translate_v1']],
      ['mangajanai_models', ['files/mangajanai']],
      ['manga_tr_models', ['files/manga_translate_models']],
    ];
    for (const [key, expected] of expectations) {
      expect(await targetsFor(fs, l, key), key).toEqual(expected);
    }
  });

  it('temp 目标 = cacheDir 下**不在**白名单里的每一项（含 share_temp）', async () => {
    const fs = syntheticFs({
      'cache/ehimg/a': 1,
      'cache/image_cache/b': 2,
      'cache/comic_image_cache/c': 3,
      'cache/comic_processed_v1/d': 4,
      'cache/manga_translate_v1/e': 5,
      'cache/share_temp/f': 6,
      'cache/epub_123/g': 7,
      'cache/scratch.bin': 8,
    });
    const targets = (await targetsFor(fs, layout(), 'temp')).sort();
    expect(targets).toEqual([
      'cache/epub_123',
      'cache/scratch.bin',
      'cache/share_temp',
    ]);
  });

  it('temp 清理：share_temp 只删陈旧子项（目录本身保留）、epub_* 与散落文件按 2 分钟删除、白名单目录不碰', async () => {
    const now = 1_000_000_000;
    // mtime = 1（远早于 now - 15min / now - 2min）⇒ 代表「全部已静默」。
    const fs = syntheticFs(
      {
        'cache/share_temp/stale.txt': 1,
        'cache/epub_1/page.html': 1,
        'cache/old.bin': 1,
        'cache/ehimg/a': 1,
        'cache/image_cache/b': 1,
        'cache/comic_image_cache/c': 1,
        'cache/comic_processed_v1/d': 1,
        'cache/manga_translate_v1/e': 1,
      },
      1,
    );
    await clearTargets(fs, layout(), 'temp', now);
    // Kotlin L245-246 `f.name == "share_temp" && f.isDirectory -> f.listFiles()?.forEach { … }`
    // —— 删的是**子项**，share_temp 目录本身不动。
    expect(await fs.stat('cache/share_temp')).not.toBeNull();
    expect(await fs.stat('cache/share_temp/stale.txt')).toBeNull();
    expect(await fs.stat('cache/epub_1')).toBeNull();
    expect(await fs.stat('cache/old.bin')).toBeNull();
    for (const dir of CACHE_MANAGED_SUBDIRS) {
      expect((await fs.stat(`cache/${dir}`))?.isDirectory, dir).toBe(true);
    }
  });

  it('temp 清理：15 分钟内的 share_temp 子项与 2 分钟内有写入的 epub_* 都保留', async () => {
    const now = 1_000_000_000;
    const fs = syntheticFs(
      {
        'cache/share_temp/fresh.txt': 1,
        'cache/epub_9/page.html': 1,
        'cache/old.bin': 1,
      },
      now - 1_000, // 刚写过
    );
    await clearTargets(fs, layout(), 'temp', now);
    expect((await fs.stat('cache/share_temp/fresh.txt'))?.size).toBe(1);
    expect((await fs.stat('cache/epub_9/page.html'))?.size).toBe(1);
    expect((await fs.stat('cache/old.bin'))?.size).toBe(1);
  });
});
