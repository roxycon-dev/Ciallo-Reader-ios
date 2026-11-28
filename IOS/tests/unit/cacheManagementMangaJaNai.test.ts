/**
 * cacheManagementMangaJaNai.test.ts —— 缓存管理页的 MangaJaNai 模型行。
 *
 * 参照 `CacheManagementScreen.kt`（固定快照）：
 *   · L231 `"mangajanai_models" -> listOf(File(context.filesDir, "mangajanai"))`
 *   · L348 `val mangaJaNaiSize = dirSize(File(filesDir, "mangajanai"))`
 *   · L355 `mangajanai` 从「其他」的已知目录集合中排除（不重复计入 other）
 *   · L415-418 `if (mangaJaNaiSize > 0)` → zone 1、deletable、「按需下载」、确认文案
 *
 * 范围：只验证「filesDir/mangajanai 下的既有/遗留模型资产 → 可删除行」这一条，
 * 与增强引擎当前是否可用无关，也不新增自动下载、不碰全局页面删除。
 *
 * 全部文件系统内容是**惰性合成**（内存树），不读取任何真实用户/缓存文件。
 */
import { describe, expect, it } from 'vitest';

import {
  MANGA_JANAI_MODEL_DIR,
  ONE_TAP_CACHE_KEYS,
  clearAllCache,
  clearRow,
  dirSize,
  scanStorage,
  targetsFor,
  type CacheFileSystemApi,
  type CacheLayout,
  type CacheFsNode,
} from '@core/cache/cacheManagement';

/* ── 惰性合成文件系统：只有本文件里显式给出的路径存在 ── */

interface SyntheticFile {
  readonly size: number;
  readonly lastModified: number;
}

function syntheticLayout(): CacheLayout {
  return {
    filesDir: 'files',
    cacheDir: 'cache',
    dataDir: 'data',
    externalCacheDirs: [],
    externalFilesDirs: [],
    externalMediaDirs: [],
  };
}

function nameOf(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

function createSyntheticFs(seed: Readonly<Record<string, number>>): CacheFileSystemApi {
  const files = new Map<string, SyntheticFile>();
  const dirs = new Set<string>(['files', 'cache', 'data']);
  const parentOf = (path: string): string => path.slice(0, path.lastIndexOf('/'));

  for (const [path, size] of Object.entries(seed)) {
    files.set(path, { size, lastModified: 1 });
    let parent = parentOf(path);
    while (parent !== '' && !dirs.has(parent)) {
      dirs.add(parent);
      parent = parentOf(parent);
    }
  }

  const exists = async (path: string): Promise<boolean> =>
    files.has(path) || dirs.has(path);

  const childrenOf = (dir: string): string[] =>
    [...files.keys(), ...dirs]
      .filter((path) => path.includes('/') && parentOf(path) === dir)
      .filter((path) => path !== dir);

  const stat = async (path: string): Promise<CacheFsNode | null> => {
    if (files.has(path)) {
      const file = files.get(path);
      return {
        name: nameOf(path),
        path,
        isDirectory: false,
        size: file?.size ?? 0,
        lastModified: file?.lastModified ?? 0,
      };
    }
    if (dirs.has(path)) {
      return { name: nameOf(path), path, isDirectory: true, size: 0, lastModified: 0 };
    }
    return null;
  };

  const deleteRecursively = async (path: string): Promise<void> => {
    files.delete(path);
    dirs.delete(path);
    for (const child of childrenOf(path)) await deleteRecursively(child);
  };

  return {
    stat,
    listNodes: async (dir) => {
      if (!dirs.has(dir)) return [];
      const nodes = await Promise.all(childrenOf(dir).map((path) => stat(path)));
      return nodes.filter((node): node is CacheFsNode => node !== null);
    },
    deleteRecursively,
    // 不模拟 StatFs / StorageStatsManager / split APK：
    volumeStats: async () => null,
    packageStats: async () => null,
    packageInstallPaths: () => [],
    // FileSystemApi 成员：本用例不直接使用，保持最小实现。
    readFile: async (path) => {
      const file = files.get(path);
      if (file === undefined) throw new Error(`no such file: ${path}`);
      return new Uint8Array(file.size);
    },
    writeFile: async (path, data) => {
      files.set(path, { size: data.length, lastModified: 1 });
    },
    exists,
    delete: async (path) => {
      files.delete(path);
      dirs.delete(path);
    },
    list: async (dir) => (dirs.has(dir) ? childrenOf(dir).map(nameOf) : []),
  };
}

const LEGACY_MODEL_BYTES = 4096;
const FULL_ONNX_BYTES = 2048;
const PREVIOUS_ONNX_BYTES = 1024;

/** filesDir/mangajanai/{full/full.onnx,full/full.param,2x-1200p-v1.onnx} —— 旧版/模型资产。 */
function legacyModelSeed(): Record<string, number> {
  return {
    'files/mangajanai/full/full.onnx': FULL_ONNX_BYTES,
    'files/mangajanai/full/full.param': LEGACY_MODEL_BYTES,
    'files/mangajanai/2x-1200p-v1.onnx': PREVIOUS_ONNX_BYTES,
  };
}

/* ── 测试 ── */

describe('缓存管理：filesDir/mangajanai 的既有模型资产', () => {
  it('目录常量与 Android L231 的目标路径一致', async () => {
    expect(MANGA_JANAI_MODEL_DIR).toBe('mangajanai');
    const fs = createSyntheticFs({});
    expect(await targetsFor(fs, syntheticLayout(), 'mangajanai_models')).toEqual([
      'files/mangajanai',
    ]);
  });

  it('size>0 时出现可删除的 zone 1「MangaJaNai 模型」行（确认文案齐备）', async () => {
    const fs = createSyntheticFs(legacyModelSeed());
    const scanned = await scanStorage(fs, syntheticLayout(), 1_000);

    const row = scanned.rows.find((candidate) => candidate.key === 'mangajanai_models');
    expect(row).toBeDefined();
    expect(row?.name).toBe('MangaJaNai 模型');
    expect(row?.desc).toBe('按需下载');
    expect(row?.size).toBe(LEGACY_MODEL_BYTES + FULL_ONNX_BYTES + PREVIOUS_ONNX_BYTES);
    expect(row?.zone).toBe(1);
    expect(row?.deletable).toBe(true);
    expect(row?.confirmTip).toBe('再次增强时会重新下载模型。');
    // Android L416-417 不传 countLabel。
    expect(row?.countLabel ?? null).toBeNull();
  });

  it('行内字节数只统计 filesDir/mangajanai，不进「其他」也不重复进总数', async () => {
    const fs = createSyntheticFs(legacyModelSeed());
    const scanned = await scanStorage(fs, syntheticLayout(), 1_000);
    const modelBytes = LEGACY_MODEL_BYTES + FULL_ONNX_BYTES + PREVIOUS_ONNX_BYTES;

    // L355：mangajanai 从 filesDir 的已知目录集合中排除 → other 不含它。
    expect(scanned.otherSize).toBe(0);
    expect(scanned.rows.some((row) => row.key === 'other')).toBe(false);
    // L365 的总数只加一次；other 已排除，故总和恰等于模型目录大小。
    expect(scanned.appTotalSize).toBe(modelBytes);
    expect(await dirSize(fs, 'files/mangajanai')).toBe(modelBytes);
  });

  it('与其它数据并存时总数守恒：other 不含模型，总和各计一次', async () => {
    const fs = createSyntheticFs({
      ...legacyModelSeed(),
      'files/downloads/book.epub': 100,
      'files/mystery/leftover.bin': 64,
      'data/databases/library.db': 32,
    });
    const scanned = await scanStorage(fs, syntheticLayout(), 1_000);
    const modelBytes = LEGACY_MODEL_BYTES + FULL_ONNX_BYTES + PREVIOUS_ONNX_BYTES;

    const row = scanned.rows.find((candidate) => candidate.key === 'mangajanai_models');
    expect(row?.size).toBe(modelBytes);
    // 未归类目录照旧进「其他」（mystery 64）；databases 属已知 dataDir 目录，不算 other。
    expect(scanned.otherSize).toBe(64);
    expect(scanned.rows.find((candidate) => candidate.key === 'other')?.size).toBe(64);
    // 总数：模型 + downloads 100 + other 64 + appdata(databases) 32，每项只计一次。
    expect(scanned.appTotalSize).toBe(modelBytes + 100 + 64 + 32);
  });

  it('目录缺失或只有 0 字节文件时不出行、总数为 0（保持 absent/zero 行为）', async () => {
    const empty = await scanStorage(createSyntheticFs({}), syntheticLayout(), 1_000);
    expect(empty.rows.some((row) => row.key === 'mangajanai_models')).toBe(false);
    expect(empty.appTotalSize).toBe(0);

    const zero = await scanStorage(
      createSyntheticFs({ 'files/mangajanai/full/full.onnx': 0 }),
      syntheticLayout(),
      1_000,
    );
    expect(zero.rows.some((row) => row.key === 'mangajanai_models')).toBe(false);
    expect(zero.appTotalSize).toBe(0);
  });

  it('clearRow 只删 filesDir/mangajanai 子树，兄弟目录与相邻前缀文件不受影响', async () => {
    const fs = createSyntheticFs({
      ...legacyModelSeed(),
      'files/mangajanai_notes.txt': 7,
      'files/downloads/book.epub': 100,
      'files/manga_translate_models/model.bin': 512,
      'cache/manga_translate_v1/page.json': 256,
    });
    const layout = syntheticLayout();

    const result = await clearRow(fs, layout, 'mangajanai_models', 1_000);
    const modelBytes = LEGACY_MODEL_BYTES + FULL_ONNX_BYTES + PREVIOUS_ONNX_BYTES;
    expect(result).toEqual({ kind: 'freed', freed: modelBytes });

    expect(await fs.stat('files/mangajanai')).toBeNull();
    expect(await fs.stat('files/mangajanai/full/full.onnx')).toBeNull();
    // 兄弟/相邻前缀不受影响
    expect((await fs.stat('files/mangajanai_notes.txt'))?.size).toBe(7);
    expect((await fs.stat('files/downloads/book.epub'))?.size).toBe(100);
    expect((await fs.stat('files/manga_translate_models/model.bin'))?.size).toBe(512);
    expect((await fs.stat('cache/manga_translate_v1/page.json'))?.size).toBe(256);

    const rescanned = await scanStorage(fs, layout, 1_000);
    expect(rescanned.rows.some((row) => row.key === 'mangajanai_models')).toBe(false);
  });

  it('一键清理不包含模型目录（无自动下载 / 不全局删页）', async () => {
    expect(ONE_TAP_CACHE_KEYS).not.toContain('mangajanai_models');
    expect(ONE_TAP_CACHE_KEYS).not.toContain(MANGA_JANAI_MODEL_DIR);

    const fs = createSyntheticFs({
      ...legacyModelSeed(),
      'cache/temp/scratch.bin': 16,
    });
    // now 远晚于合成文件的 lastModified(1)，so temp 桶的 2 分钟保护不生效。
    const result = await clearAllCache(fs, syntheticLayout(), 10_000_000);

    expect(result).toEqual({ kind: 'freed', freed: 16 });
    expect((await fs.stat('files/mangajanai/full/full.onnx'))?.size).toBe(FULL_ONNX_BYTES);
  });
});
