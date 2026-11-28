/**
 * downloadCoverDirsParity.test.ts —— 下载封面目录（`download_covers`）的两处 Kotlin 权威。
 *
 * 背景（`IOS/docs/PORT_STATUS.md` 已登记）：1.6.8 给「封面」加了第 5 个目录
 * `download_covers`（`lib/download/DownloadedCover` 落盘的原始编码封面），iOS 侧原先两边都漏：
 *
 *   · `CacheManagementScreen.kt:86`  `COVER_DIRS = listOf(…5 个…)`
 *     → 漏了它，「封面图片」分区的统计与清理都少算一块；
 *   · `BackupArchive.kt:24`         `ownedNames = setOf(…13 个…)`
 *     → 漏了它，备份 ZIP 里没有下载封面，Android 备份 → iOS 恢复会静默丢图。
 *
 * 本文件把这两张表钉在**运行时解析出来的 Kotlin 原文**上（`tests/helpers/androidReference`），
 * 而不是照文档再抄一遍：
 *   1. Kotlin 快照自身先验（5 / 13），快照被换掉时先报错；
 *   2. iOS `COVER_DIRS` 与 Kotlin 逐字同序（顺序影响「封面图片」详情里的目标列表）；
 *   3. iOS `OWNED_NAMES`（模块私有，只能读原文）与 Kotlin 集合相等、条数 13，
 *      并且 `isOwnedFilesDir()` 对这 13 个名字全部为真；
 *   4. **统计路径与清理路径同源**：`scanStorage()` 的「封面图片」行大小必须等于
 *      `targetsFor('covers')` 逐个量出来的和，`clearRow('covers')` 必须删掉同一批目录、
 *      且不碰兄弟目录 —— 两条路各自写死一份清单时，这里会先炸；
 *   5. 备份路径：5 个封面目录（含 `download_covers`）里的文件真的进了 ZIP，
 *      非 owned 目录不进，且 `readBackupArchiveBytes()` 能原样读回。
 *
 * 全部文件系统内容为惰性合成的内存树，不读任何真实用户/缓存文件。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';

import {
  CACHE_MANAGED_SUBDIRS,
  COVER_DIRS,
  DETAIL_FIRST_KEYS,
  ONE_TAP_CACHE_KEYS,
  ZONE_META,
  clearRow,
  dirSize,
  scanStorage,
  targetsFor,
  type CacheFileSystemApi,
  type CacheFsNode,
  type CacheLayout,
} from '@core/cache/cacheManagement';
import {
  buildBackupArchiveBytes,
  isOwnedFilesDir,
  readBackupArchiveBytes,
} from '@core/backup/backupArchive';

import { androidReference } from '../helpers/androidReference';

/* ══════════════════ 1. 两份 Kotlin 原文 ══════════════════ */

const CACHE_KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/CacheManagementScreen.kt'),
  'utf8',
);
const BACKUP_KT = readFileSync(
  androidReference('app/src/main/java/com/example/data/BackupArchive.kt'),
  'utf8',
);

/** iOS 侧模块私有常量的原文（`OWNED_NAMES` 不导出，只能双源互证）。 */
const BACKUP_TS = readFileSync(
  path.resolve(import.meta.dirname, '../../src/core/backup/backupArchive.ts'),
  'utf8',
);

/** 取出 `name = listOf("a", "b", …)` / `setOf(…)` 参数里的全部字符串字面量。 */
function kotlinLiterals(text: string, declaration: string): string[] {
  const start = text.indexOf(declaration);
  if (start < 0) throw new Error(`kotlin declaration not found: ${declaration}`);
  const open = text.indexOf('(', start);
  const close = text.indexOf(')', open);
  if (open < 0 || close < 0) throw new Error(`unbalanced call after: ${declaration}`);
  return [...text.slice(open + 1, close).matchAll(/"([^"]*)"/g)].map((m) => m[1] as string);
}

/** 取出 TS `const NAME = new Set([...])` 里的字符串字面量。 */
function tsSetLiterals(text: string, name: string): string[] {
  const m = new RegExp(`const\\s+${name}\\s*=\\s*new Set\\(\\[([\\s\\S]*?)\\]\\)`).exec(text);
  if (m === null) throw new Error(`ts declaration not found: ${name}`);
  return [...(m[1] ?? '').matchAll(/'([^']*)'|"([^"]*)"/g)].map(
    (x) => (x[1] ?? x[2]) as string,
  );
}

const KOTLIN_COVER_DIRS = kotlinLiterals(CACHE_KT, 'private val COVER_DIRS = listOf(');
const KOTLIN_OWNED_NAMES = kotlinLiterals(BACKUP_KT, 'private val ownedNames = setOf(');
const TS_OWNED_NAMES = tsSetLiterals(BACKUP_TS, 'OWNED_NAMES');

/* ══════════════════ 2. 惰性合成文件系统 ══════════════════ */

const NOW = 1_000;
const LAYOUT: CacheLayout = {
  filesDir: 'files',
  cacheDir: 'cache',
  dataDir: 'data',
  externalCacheDirs: [],
  externalFilesDirs: [],
  externalMediaDirs: [],
};

interface SyntheticFile {
  readonly size: number;
  readonly lastModified: number;
}

function pathName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

function pathParent(path: string): string {
  return path.slice(0, path.lastIndexOf('/'));
}

function createSyntheticFs(seed: Readonly<Record<string, number>>): CacheFileSystemApi {
  const files = new Map<string, SyntheticFile>();
  const dirs = new Set<string>(['files', 'cache', 'data']);

  for (const [filePath, size] of Object.entries(seed)) {
    files.set(filePath, { size, lastModified: 1 });
    let parent = pathParent(filePath);
    while (parent !== '' && !dirs.has(parent)) {
      dirs.add(parent);
      parent = pathParent(parent);
    }
  }

  const childrenOf = (dir: string): string[] =>
    [...files.keys(), ...dirs].filter(
      (candidate) => candidate.includes('/') && pathParent(candidate) === dir && candidate !== dir,
    );

  const stat = async (target: string): Promise<CacheFsNode | null> => {
    const file = files.get(target);
    if (file !== undefined) {
      return {
        name: pathName(target),
        path: target,
        isDirectory: false,
        size: file.size,
        lastModified: file.lastModified,
      };
    }
    if (dirs.has(target)) {
      return { name: pathName(target), path: target, isDirectory: true, size: 0, lastModified: 0 };
    }
    return null;
  };

  const deleteRecursively = async (target: string): Promise<void> => {
    const children = childrenOf(target);
    files.delete(target);
    dirs.delete(target);
    for (const child of children) await deleteRecursively(child);
  };

  return {
    stat,
    listNodes: async (dir) => {
      if (!dirs.has(dir)) return [];
      const nodes = await Promise.all(childrenOf(dir).map((candidate) => stat(candidate)));
      return nodes.filter((node): node is CacheFsNode => node !== null);
    },
    deleteRecursively,
    volumeStats: async () => null,
    packageStats: async () => null,
    packageInstallPaths: () => [],
    readFile: async (target) => {
      const file = files.get(target);
      if (file === undefined) throw new Error(`no such file: ${target}`);
      return new Uint8Array(file.size);
    },
    writeFile: async (target, data) => {
      files.set(target, { size: data.length, lastModified: 1 });
    },
    exists: async (target) => files.has(target) || dirs.has(target),
    delete: async (target) => {
      files.delete(target);
      dirs.delete(target);
    },
    list: async (dir) => (dirs.has(dir) ? childrenOf(dir).map(pathName) : []),
  };
}

/** 5 个封面目录，每个给一个互不相同的字节数（合计可辨）。 */
const COVER_BYTES: Readonly<Record<string, number>> = {
  comic_covers: 10,
  epub_covers: 20,
  fb2_covers: 30,
  mobi_covers: 40,
  download_covers: 50,
};
const COVER_TOTAL = Object.values(COVER_BYTES).reduce((sum, size) => sum + size, 0);

/** `files/<cover>/cover.jpg` —— 每个封面目录一个文件。 */
function coverSeed(): Record<string, number> {
  const seed: Record<string, number> = {};
  for (const [dir, size] of Object.entries(COVER_BYTES)) seed[`files/${dir}/cover.jpg`] = size;
  return seed;
}

/* ══════════════════ 3. CacheManagementScreen.kt:86 — COVER_DIRS ══════════════════ */

describe('CacheManagementScreen.kt:86 — 封面目录清单', () => {
  it('Kotlin 原文是 5 个目录（快照本身先验，含 download_covers）', () => {
    expect(KOTLIN_COVER_DIRS).toHaveLength(5);
    expect(KOTLIN_COVER_DIRS).toEqual([
      'comic_covers',
      'epub_covers',
      'fb2_covers',
      'mobi_covers',
      'download_covers',
    ]);
    expect(CACHE_KT).toContain(
      'COVER_DIRS = listOf("comic_covers", "epub_covers", "fb2_covers", "mobi_covers", "download_covers")',
    );
  });

  it('iOS COVER_DIRS 与 Kotlin 逐字同序（顺序即详情列表顺序）', () => {
    expect([...COVER_DIRS]).toEqual(KOTLIN_COVER_DIRS);
    expect(COVER_DIRS).toHaveLength(5);
  });

  it('统计路径与清理路径指向同一批目录，且「其他」不含它们', async () => {
    // targetsFor('covers') —— 清理路径（clearTargets 对所有非 temp key 走它）。
    const fs = createSyntheticFs({
      ...coverSeed(),
      'files/downloads/book.epub': 100,
      'files/cover_thumbs/thumb.jpg': 64,
      'cache/temp/scratch.bin': 16,
    });

    const expectedTargets = KOTLIN_COVER_DIRS.map((name) => `files/${name}`);
    expect(await targetsFor(fs, LAYOUT, 'covers')).toEqual(expectedTargets);

    // 统计路径（scanStorage L344 / L755）：行大小必须等于逐目标量出来的和。
    const scanned = await scanStorage(fs, LAYOUT, NOW);
    const coverRow = scanned.rows.find((row) => row.key === 'covers');
    expect(coverRow).toBeDefined();
    expect(coverRow?.size).toBe(COVER_TOTAL);
    let measured = 0;
    for (const target of await targetsFor(fs, LAYOUT, 'covers')) measured += await dirSize(fs, target);
    expect(measured).toBe(COVER_TOTAL);

    // 5 个目录都属 KNOWN_FILES_DIRS（由 COVER_DIRS 展开）→ 不进「其他」；
    // 非清单目录 cover_thumbs 照旧进「其他」，证明没有被前缀/包含式误吞。
    expect(scanned.otherSize).toBe(64);
    expect(scanned.rows.find((row) => row.key === 'other')?.size).toBe(64);
    expect(scanned.appTotalSize).toBe(COVER_TOTAL + 100 + 64 + 16);

    // 清理路径：删掉的正是这 5 个目录，兄弟目录一个不动。
    const result = await clearRow(fs, LAYOUT, 'covers', NOW);
    expect(result).toEqual({ kind: 'freed', freed: COVER_TOTAL });
    for (const name of KOTLIN_COVER_DIRS) {
      expect(await fs.stat(`files/${name}`), `${name} 应被删除`).toBeNull();
    }
    expect((await fs.stat('files/cover_thumbs/thumb.jpg'))?.size).toBe(64);
    expect((await fs.stat('files/downloads/book.epub'))?.size).toBe(100);
    expect((await fs.stat('cache/temp/scratch.bin'))?.size).toBe(16);

    // 清理后重扫：封面行归零，其他分区不受影响（两条路读的是同一份清单）。
    const rescanned = await scanStorage(fs, LAYOUT, NOW);
    expect(rescanned.rows.find((row) => row.key === 'covers')?.size).toBe(0);
    expect(rescanned.otherSize).toBe(64);
  });
});

/* ══════════════════ 4. BackupArchive.kt:24 — ownedNames ══════════════════ */

describe('BackupArchive.kt:24 — ownedNames（备份资产目录）', () => {
  it('Kotlin 原文是 13 个目录，且含 download_covers', () => {
    expect(KOTLIN_OWNED_NAMES).toHaveLength(13);
    expect(KOTLIN_OWNED_NAMES).toContain('download_covers');
    expect(new Set(KOTLIN_OWNED_NAMES).size).toBe(13);
  });

  it('iOS OWNED_NAMES 与 Kotlin 集合相等（条数 13）', () => {
    // setOf 的顺序不是用户可见语义 → 断言集合 + 条数。
    expect(TS_OWNED_NAMES).toHaveLength(13);
    expect(new Set(TS_OWNED_NAMES).size).toBe(13);
    expect([...new Set(TS_OWNED_NAMES)].sort()).toEqual([...new Set(KOTLIN_OWNED_NAMES)].sort());
  });

  it('isOwnedFilesDir() 对 13 个名字全部为真，对清单外的名字为假', () => {
    for (const name of KOTLIN_OWNED_NAMES) {
      expect(isOwnedFilesDir(name), `owned("${name}") 必须为真`).toBe(true);
    }
    for (const name of ['cover_thumbs', 'downloads', 'databases', 'js_sources', '']) {
      expect(isOwnedFilesDir(name), `owned("${name}") 必须为假`).toBe(false);
    }
  });

  it('备份真的打包 5 个封面目录（含 download_covers），非 owned 目录不进包', async () => {
    const fs = createSyntheticFs({
      ...coverSeed(),
      'files/imports/book.epub': 7,
      'files/cover_thumbs/thumb.jpg': 64,
      'files/downloads/book.epub': 100,
    });
    const bytes = await buildBackupArchiveBytes(fs, '{"version":1,"schema":12}\n', '{}', 'files');
    const entries = Object.keys(unzipSync(bytes));

    for (const name of KOTLIN_COVER_DIRS) {
      expect(entries, `${name} 必须进备份`).toContain(`files/${name}/cover.jpg`);
      // 统计/清理清单里的每个封面目录，都必须同时是备份资产（两表在这一点上不许分叉）。
      expect(isOwnedFilesDir(name)).toBe(true);
    }
    expect(entries).toContain('files/imports/book.epub');
    expect(entries).not.toContain('files/cover_thumbs/thumb.jpg');
    // `downloads` 是离线书籍（单独入口），不属于 owned 资产。
    expect(entries).not.toContain('files/downloads/book.epub');

    // 回读：恢复侧拿到同一份文件集合（Android 备份 → iOS 恢复不丢下载封面）。
    const restored = readBackupArchiveBytes(bytes);
    expect([...restored.files.keys()].sort()).toEqual(
      [...entries.filter((name) => name.startsWith('files/'))].sort(),
    );
    expect(restored.files.has('files/download_covers/cover.jpg')).toBe(true);
  });
});

/* ══════════════════ 5. 同文件内其余「镜像 Kotlin」的清单（防漂移） ══════════════════ */

/**
 * 这两个文件里还有三张清单也照着 Kotlin 手抄而来。已核对与快照一致、生产代码不动，
 * 但同样钉住——它们是 `COVER_DIRS` 的邻居，抄错一份的代价和 `download_covers` 一样。
 */
describe('CacheManagementScreen.kt — 同文件其余镜像清单', () => {
  it('ONE_TAP_CACHE_KEYS 是 Kotlin L292 的 6 个 key，同序', () => {
    const match = /val keys = listOf\(([^)]*)\)/.exec(CACHE_KT);
    expect(match).not.toBeNull();
    const kotlin = [...(match?.[1] ?? '').matchAll(/"([^"]*)"/g)].map((m) => m[1] as string);
    expect(kotlin).toEqual([
      'ehimg',
      'image_cache',
      'comic_image_cache',
      'comic_processed',
      'external_cache',
      'temp',
    ]);
    expect([...ONE_TAP_CACHE_KEYS]).toEqual(kotlin);
  });

  it('CACHE_MANAGED_SUBDIRS 是 Kotlin 的 5 个受管子目录（setOf 两处一致）', () => {
    const rows = CACHE_KT.split('\n').filter((line) =>
      line.includes('setOf("ehimg", "image_cache", "comic_image_cache", "comic_processed_v1", "manga_translate_v1")'),
    );
    // L204（targetsFor / temp）与 L244（clearTargets / temp）各一处。
    expect(rows).toHaveLength(2);
    expect([...CACHE_MANAGED_SUBDIRS].sort()).toEqual(
      ['comic_processed_v1', 'comic_image_cache', 'ehimg', 'image_cache', 'manga_translate_v1'].sort(),
    );
    expect(CACHE_MANAGED_SUBDIRS.size).toBe(5);
  });

  it('DETAIL_FIRST_KEYS 是 Kotlin L633 的 4 个 key', () => {
    expect(CACHE_KT).toContain('if (row.key in setOf("downloads", "imports", "comics", "covers"))');
    expect([...DETAIL_FIRST_KEYS].sort()).toEqual(['comics', 'covers', 'downloads', 'imports']);
    expect(DETAIL_FIRST_KEYS.size).toBe(4);
  });

  it('ZONE_META 是 Kotlin L592 的 zone → 标题映射，同序', () => {
    // `tr("…")` 自带右括号，所以不能按第一个 `)` 截断——取到行尾。
    const match = /val zoneMeta = listOf\((.*)$/m.exec(CACHE_KT);
    expect(match).not.toBeNull();
    const kotlin = [...(match?.[1] ?? '').matchAll(/(\d) to tr\("([^"]*)"\)/g)].map((m) => [
      Number(m[1]),
      m[2] as string,
    ]);
    expect(kotlin).toEqual([
      [0, '可清理缓存'],
      [1, '离线内容与个人文件'],
      [2, '应用与设置'],
    ]);
    expect(ZONE_META.map(([zone, title]) => [zone, title])).toEqual(kotlin);
  });
});
