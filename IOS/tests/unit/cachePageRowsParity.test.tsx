/**
 * cachePageRowsParity.test.tsx —— 缓存管理页的**页面层**对拍（A 区）。
 *
 * 权威源：`novel-reader/app/src/main/java/com/example/ui/CacheManagementScreen.kt`（a9c3baa4，855 行）。
 * 覆盖任务书点名的五件事，全部落在**渲染出来的真实页面**上（`<CacheManagementPage/>`，注入合成
 * `CacheFileSystemApi`，不碰任何真实文件）：
 *
 *   ① **行表与行序**：Kotlin L398-444 `rows += StorageRow(...)` 的 push 顺序 → 三个分区内的行顺序；
 *   ② **每行的副标题**：`StorageRow.desc` 逐字（Kotlin 里 `desc` 是 `tr(rawDesc)` getter，L105）；
 *   ③ **每行的大小**：`formatSize(row.size)`（Kotlin L624）；
 *   ④ **一键清理键**：Kotlin L292 的 6 个 key ↔ `ONE_TAP_CACHE_KEYS`；
 *   ⑤ **确认框文案**：Kotlin L661-676 —— 标题 `删除「X」`，正文是**两个** `Text`
 *      （主句正常色 + `confirmTip` 次级色），不是一段拼起来的字符串；
 *   ⑥ **分区标题**：Kotlin L592 `zoneMeta` 的 0/1/2 三条标题与顺序。
 *
 * 另外两处行内语言（Kotlin L638-646）也在这里钉住：删除图标按 zone 变色、不可删但有明细的行
 * 尾部有 `WenkuSymbol.Forward` 箭头。
 *
 * 说明：iOS 的「漫画译文缓存 / 漫画翻译模型」两行在原生 runtime 存在时才出现（见页面 KDoc），
 * web 目标下 `getMangaTranslationRuntime()` 返回 null，因此**渲染层**看不到这两行。它们掉到行尾
 * 的历史缺陷由 `orderCacheRows()` 的纯函数用例覆盖（第 ② 条），不依赖 runtime。
 */
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import { AppLanguage, setAppLanguage } from '@core/i18n';
import {
  ONE_TAP_CACHE_KEYS,
  ZONE_META,
  formatSize,
  type CacheFileSystemApi,
  type CacheFsNode,
  type CacheLayout,
  type StorageRow,
} from '@core/cache/cacheManagement';
import {
  CACHE_ROW_ORDER,
  CacheManagementPage,
  confirmParagraphs,
  deleteTintOf,
  orderCacheRows,
} from '@ui/pages/CacheManagementPage';
import { androidReference } from '../helpers/androidReference';

const KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/CacheManagementScreen.kt'),
  'utf8',
);

/* ── Kotlin 侧解析 ── */

interface KotlinRow {
  readonly key: string;
  readonly name: string;
  readonly desc: string;
}

/** Kotlin L398-444：`rows += StorageRow("key", "name", "desc", …)`，按源码顺序。 */
function kotlinRows(): KotlinRow[] {
  const out: KotlinRow[] = [];
  for (const m of KT.matchAll(/StorageRow\("([^"]+)",\s*"([^"]+)",\s*"([^"]*)"/g)) {
    const [, key, name, desc] = m;
    if (key === undefined || name === undefined || desc === undefined) continue;
    out.push({ key, name, desc });
  }
  return out;
}

/** Kotlin L592 `val zoneMeta = listOf(0 to tr("…"), 1 to tr("…"), 2 to tr("…"))`。 */
function kotlinZoneTitles(): string[] {
  const m = /val zoneMeta = listOf\(\s*0 to tr\("([^"]+)"\),\s*1 to tr\("([^"]+)"\),\s*2 to tr\("([^"]+)"\)\s*\)/.exec(
    KT,
  );
  return m === null ? [] : [m[1] ?? '', m[2] ?? '', m[3] ?? ''];
}

/* ── 惰性合成文件系统（只有本文件列出的路径存在） ── */

function syntheticLayout(): CacheLayout {
  return {
    filesDir: 'files',
    cacheDir: 'cache',
    dataDir: 'data',
    externalCacheDirs: ['ext/cache'],
    externalFilesDirs: [],
    externalMediaDirs: [],
  };
}

function nameOf(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

function parentOf(path: string): string {
  return path.slice(0, path.lastIndexOf('/'));
}

function createSyntheticFs(seed: Readonly<Record<string, number>>): CacheFileSystemApi {
  const files = new Map<string, number>();
  const dirs = new Set<string>(['files', 'cache', 'data', 'ext']);
  for (const [path, size] of Object.entries(seed)) {
    files.set(path, size);
    let parent = parentOf(path);
    while (parent !== '' && !dirs.has(parent)) {
      dirs.add(parent);
      parent = parentOf(parent);
    }
  }

  const childrenOf = (dir: string): string[] =>
    [...files.keys(), ...dirs].filter((path) => path.includes('/') && parentOf(path) === dir);

  const stat = async (path: string): Promise<CacheFsNode | null> => {
    if (files.has(path)) {
      return {
        name: nameOf(path),
        path,
        isDirectory: false,
        size: files.get(path) ?? 0,
        lastModified: 1,
      };
    }
    if (dirs.has(path)) {
      return { name: nameOf(path), path, isDirectory: true, size: 0, lastModified: 1 };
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
    volumeStats: async () => null,
    packageStats: async () => null,
    packageInstallPaths: () => [],
    readFile: async (path) => {
      const size = files.get(path);
      if (size === undefined) throw new Error(`no such file: ${path}`);
      return new Uint8Array(size);
    },
    writeFile: async (path, data) => {
      files.set(path, data.length);
    },
    exists: async (path) => files.has(path) || dirs.has(path),
    delete: async (path) => {
      files.delete(path);
      dirs.delete(path);
    },
    list: async (dir) => (dirs.has(dir) ? childrenOf(dir).map(nameOf) : []),
  };
}

/**
 * 合成盘面（每一条都对应 Kotlin 的一个统计口径）：
 *   zone 0 —— ehimg / image_cache / comic_image_cache / comic_processed / external_cache / temp
 *   zone 1 —— mangajanai_models / downloads / imports / comics / covers / webview /
 *             personalization / book_images / sources
 *   zone 2 —— appdata / other
 */
const SEED: Readonly<Record<string, number>> = {
  'cache/ehimg/a.jpg': 4096,
  'cache/image_cache/b.jpg': 2048,
  'cache/comic_image_cache/c.jpg': 1024,
  'cache/comic_processed_v1/d.jpg': 512,
  'ext/cache/e.bin': 256,
  'cache/temp/f.tmp': 128,
  'files/mangajanai/m.onnx': 8192,
  'files/downloads/book.epub': 16384,
  'files/imports/x.epub': 32,
  'files/comics_1/p.jpg': 2048,
  'files/comic_covers/cc.jpg': 64,
  'data/app_webview/Cookies': 16,
  'files/custom_font.ttf': 8,
  'files/epub_images/1.jpg': 4,
  'files/js_sources/a.js': 2,
  'files/novel_reader_backup.json': 2,
  'data/databases/app.db': 1024,
  'files/leftover.dat': 1,
};

const EXPECTED_SIZES: Readonly<Record<string, number>> = {
  ehimg: 4096,
  image_cache: 2048,
  comic_image_cache: 1024,
  comic_processed: 512,
  external_cache: 256,
  temp: 128,
  mangajanai_models: 8192,
  downloads: 16384,
  imports: 32,
  comics: 2048,
  covers: 64,
  webview: 16,
  personalization: 8,
  book_images: 4,
  sources: 4,
  appdata: 1024,
  other: 1,
};

const ZONE0_TOTAL = 4096 + 2048 + 1024 + 512 + 256 + 128;

/* ── 挂载工具（与 tests/unit/i18nMiscPages.test.tsx 同一路数：react-dom/client + act） ── */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mediaQueryStub = (query: string): MediaQueryList =>
  ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  }) as unknown as MediaQueryList;

beforeAll(() => {
  vi.stubGlobal('matchMedia', mediaQueryStub);
});

afterAll(() => {
  vi.unstubAllGlobals();
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
});

interface Mounted {
  readonly host: HTMLDivElement;
  readonly root: Root;
}

const mounted: Mounted[] = [];

async function flush(times = 12): Promise<void> {
  for (let i = 0; i < times; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

async function waitFor(predicate: () => boolean, label: string): Promise<void> {
  for (let attempt = 0; attempt < 120; attempt += 1) {
    if (predicate()) return;
    await flush(2);
  }
  throw new Error(`等待超时：${label}`);
}

async function mountCachePage(): Promise<Mounted> {
  const host = document.createElement('div');
  document.body.append(host);
  const root: Root = createRoot(host);
  const entry: Mounted = { host, root };
  mounted.push(entry);
  const fs = createSyntheticFs(SEED);
  await act(async () => {
    root.render(
      <CacheManagementPage fs={fs} layout={syntheticLayout()} now={() => 1_000_000} />,
    );
  });
  await waitFor(
    () => host.querySelectorAll('.cache-row').length > 0 && host.querySelector('.cache-skeleton') === null,
    '扫描完成并渲染出行',
  );
  // 行内「能否点开明细」是扫描后的第二轮异步解析，等它落定再断言箭头/删除按钮。
  await waitFor(
    () => host.querySelector('.cache-row__chevron') !== null,
    'targetsFor 解析完成（轮到不可删行画箭头）',
  );
  return entry;
}

interface RenderedRow {
  readonly name: string;
  readonly desc: string;
  readonly size: string;
  readonly hasDelete: boolean;
  readonly hasChevron: boolean;
  readonly deleteColor: string | null;
}

/**
 * 读一个节点的内联样式文本。jsdom 的 CSSOM 会拒收 `color: var(--x, y)` 这类自定义属性值，
 * 于是 `el.style.color` 可能为空串，而 React 写下的 `style` 属性仍保留原文 —— 两处都读，
 * 断言只看「token 出现在内联样式里」。
 */
function inlineStyle(node: Element | null | undefined): string {
  if (node === null || node === undefined) return '';
  return `${node.getAttribute('style') ?? ''} ${(node as HTMLElement).style.cssText ?? ''}`;
}

function renderedRows(host: HTMLElement): RenderedRow[] {
  return [...host.querySelectorAll('.cache-row')].map((row) => {
    const del = row.querySelector<HTMLButtonElement>('.cache-row__del');
    return {
      name: row.querySelector('.cache-row__name')?.textContent ?? '',
      desc: row.querySelector('.cache-row__desc')?.textContent ?? '',
      size: row.querySelector('.cache-row__size')?.textContent ?? '',
      hasDelete: del !== null,
      hasChevron: row.querySelector('.cache-row__chevron') !== null,
      deleteColor: del === null ? null : inlineStyle(del),
    };
  });
}

function zoneTitles(host: HTMLElement): string[] {
  return [...host.querySelectorAll('.cache-zone__title')].map((n) => n.textContent ?? '');
}

let page: Mounted;
let nameToKey: Map<string, string>;
let kotlin: KotlinRow[];

beforeAll(async () => {
  kotlin = kotlinRows();
  nameToKey = new Map(kotlin.map((row) => [row.name, row.key]));
  page = await mountCachePage();
}, 60_000);

afterAll(() => {
  for (const entry of mounted) {
    act(() => {
      entry.root.unmount();
    });
    entry.host.remove();
  }
});

/* ── 断言 ── */

describe('CacheManagementScreen.kt L398-444：行表与行序', () => {
  it('Kotlin 侧 21 条 StorageRow 都在（含条件插入的 external_cache / install / other）', () => {
    expect(kotlin.map((row) => row.key)).toEqual([...CACHE_ROW_ORDER]);
  });

  it('渲染出的行序 = Kotlin 的 push 顺序（按实际出现的行过滤）', () => {
    const present = new Set(renderedRows(page.host).map((row) => nameToKey.get(row.name) ?? ''));
    const expectedKeys = kotlin
      .map((row) => row.key)
      .filter((key) => present.has(key));
    expect(expectedKeys.length).toBe(17);
    expect([...present]).toEqual(expectedKeys);
  });

  it('分区标题与顺序逐字对齐 Kotlin L592 的 zoneMeta（0 / 1 / 2）', () => {
    const ktTitles = kotlinZoneTitles();
    expect(ktTitles).toEqual(['可清理缓存', '离线内容与个人文件', '应用与设置']);
    expect(ktTitles).toEqual(ZONE_META.map(([, title]) => title));
    expect(zoneTitles(page.host)).toEqual(ktTitles);
  });

  it('zone 1 的行首是「漫画译文缓存」的位置：原生 runtime 补的行不会掉到分区末尾', () => {
    // 页面把 runtime 的两行 `push` 到扫描结果末尾（见 scanTrigger 的 effect），
    // 渲染前必须过 orderCacheRows() 回到 Kotlin 顺序。
    const runtimeRows: StorageRow[] = [
      { key: 'downloads', name: '离线书籍', desc: '', size: 1, zone: 1, deletable: true },
      { key: 'covers', name: '封面图片', desc: '', size: 1, zone: 1, deletable: true },
      { key: 'manga_tr_cache', name: '漫画译文缓存', desc: '', size: 1, zone: 1, deletable: true },
      { key: 'manga_tr_models', name: '漫画翻译模型', desc: '', size: 1, zone: 1, deletable: true },
    ];
    expect(orderCacheRows(runtimeRows).map((row) => row.key)).toEqual([
      'manga_tr_cache',
      'manga_tr_models',
      'downloads',
      'covers',
    ]);
    // 未登记的 key 排在末尾，且保持它们之间的相对顺序（稳定排序）
    const unknown: StorageRow[] = [
      { key: 'zzz', name: '', desc: '', size: 1, zone: 1, deletable: true },
      { key: 'ehimg', name: '', desc: '', size: 1, zone: 0, deletable: true },
      { key: 'aaa', name: '', desc: '', size: 1, zone: 1, deletable: true },
    ];
    expect(orderCacheRows(unknown).map((row) => row.key)).toEqual(['ehimg', 'zzz', 'aaa']);
  });
});

describe('CacheManagementScreen.kt：每行的副标题与大小', () => {
  it('副标题 = Kotlin StorageRow 的第 3 个实参（逐字）', () => {
    const byName = new Map(kotlin.map((row) => [row.name, row.desc]));
    for (const row of renderedRows(page.host)) {
      expect(byName.get(row.name), `${row.name} 的 desc`).toBe(row.desc);
    }
  });

  it('大小列 = formatSize(row.size)，与 Kotlin L624 同一格式函数', () => {
    for (const row of renderedRows(page.host)) {
      const key = nameToKey.get(row.name) ?? '';
      const expected = EXPECTED_SIZES[key];
      expect(expected, `${row.name} 的期望字节`).toBeTypeOf('number');
      expect(row.size).toBe(formatSize(expected ?? 0));
    }
  });
});

describe('CacheManagementScreen.kt L638-646：行内语言', () => {
  it('删除图标按 zone 变色：zone 0 中性灰、用户数据警示红', () => {
    expect(KT).toContain(
      'tint = if (row.zone == 0) MaterialTheme.colorScheme.onSurfaceVariant',
    );
    expect(KT).toContain('else MaterialTheme.colorScheme.error');

    const rows = renderedRows(page.host);
    const ehimg = rows.find((row) => row.name === '网页图片缓存');
    const downloads = rows.find((row) => row.name === '离线书籍');
    expect(ehimg?.deleteColor).toContain('--color-medium-gray');
    expect(downloads?.deleteColor).toContain('--color-danger');
    // 纯函数层面再钉一次，避免有人把 zone 判定改反
    expect(deleteTintOf({ ...runtimeRow('x'), zone: 0 })).toContain('--color-medium-gray');
    expect(deleteTintOf({ ...runtimeRow('x'), zone: 1 })).toContain('--color-danger');
    expect(deleteTintOf({ ...runtimeRow('x'), zone: 2 })).toContain('--color-danger');
  });

  it('不可删但有明细的行画 Forward 箭头（Kotlin L642-646），可删的行没有', () => {
    expect(KT).toContain('} else if (hasDetails) {');
    expect(KT).toContain('WenkuIcon(WenkuSymbol.Forward, size = 16.dp,');

    const rows = renderedRows(page.host);
    for (const name of ['个性化文件', '书内插图', '书源与备份', '书籍数据与设置']) {
      const row = rows.find((entry) => entry.name === name);
      expect(row, `${name} 行`).toBeDefined();
      expect(row?.hasDelete, `${name} 不该有删除按钮`).toBe(false);
      expect(row?.hasChevron, `${name} 应该有进明细的箭头`).toBe(true);
    }
    const deletable = rows.find((entry) => entry.name === '离线书籍');
    expect(deletable?.hasChevron).toBe(false);
  });
});

describe('CacheManagementScreen.kt L285-309/570-574：一键清理', () => {
  it('Kotlin L292 的 6 个 key 与 ONE_TAP_CACHE_KEYS 逐项一致', () => {
    expect(KT).toContain(
      'val keys = listOf("ehimg", "image_cache", "comic_image_cache", "comic_processed", "external_cache", "temp")',
    );
    expect([...ONE_TAP_CACHE_KEYS]).toEqual([
      'ehimg',
      'image_cache',
      'comic_image_cache',
      'comic_processed',
      'external_cache',
      'temp',
    ]);
  });

  it('按钮文案与可用状态：`清理可再生缓存 · 约 X`，cacheTotal = zone 0 之和', async () => {
    const rows = renderedRows(page.host);
    const zone0 = rows
      .filter((row) => ['网页图片缓存', '图片加载缓存', '漫画原图缓存', '漫画增强缓存', '外部缓存', '其他临时文件'].includes(row.name));
    expect(zone0.map((row) => row.name)).toEqual([
      '网页图片缓存',
      '图片加载缓存',
      '漫画原图缓存',
      '漫画增强缓存',
      '外部缓存',
      '其他临时文件',
    ]);
    const label =
      page.host.querySelector<HTMLButtonElement>('.cache-page .app-button')?.textContent ?? '';
    expect(label).toBe(`清理可再生缓存 · 约 ${formatSize(ZONE0_TOTAL)}`);
    expect(page.host.querySelector<HTMLButtonElement>('.cache-page .app-button')?.disabled).toBe(
      false,
    );
  });
});

describe('CacheManagementScreen.kt L661-676：确认框文案', () => {
  it('Kotlin 是「标题 + 两个 Text」，iOS 也按两段渲染（第二段次级色）', async () => {
    expect(KT).toContain('WenkuActionSheet("删除「${row.name}」", onDismiss = { confirmRow = null }) {');
    expect(KT).toContain('Text("将删除「${row.name}」${countPart}约 ${formatSize(row.size)}。")');
    expect(KT).toContain('Text(row.confirmTip.orEmpty(), color = MaterialTheme.colorScheme.onSurfaceVariant)');

    const rows = renderedRows(page.host);
    const webview = rows.find((row) => row.name === '网页浏览数据');
    expect(webview?.hasDelete).toBe(true);

    // 「网页浏览数据」不在 DETAIL_FIRST_KEYS 里，点删除应直接进确认框（Kotlin L656-658 的中间分支）
    const del = [...page.host.querySelectorAll('.cache-row')]
      .find((row) => row.querySelector('.cache-row__name')?.textContent === '网页浏览数据')
      ?.querySelector<HTMLButtonElement>('.cache-row__del');
    await act(async () => {
      del?.click();
    });
    await flush(2);

    const dialog = page.host.querySelector('.cache-dialog');
    expect(dialog).not.toBeNull();
    expect(dialog?.getAttribute('role')).toBe('alertdialog');
    expect(dialog?.querySelector('.cache-dialog__title')?.textContent).toBe('删除「网页浏览数据」');

    const paragraphs = [...(dialog?.querySelectorAll('.cache-dialog__body p') ?? [])];
    expect(paragraphs).toHaveLength(2);
    expect(paragraphs[0]?.textContent).toBe(
      `将删除「网页浏览数据」约 ${formatSize(EXPECTED_SIZES['webview'] ?? 0)}。`,
    );
    expect(paragraphs[1]?.textContent).toBe(
      '网页书源的登录状态与浏览数据将被清除，之后需要重新登录。',
    );
    // Kotlin L665 的次级色
    expect(inlineStyle(paragraphs[1])).toContain('--color-medium-gray');
    // Kotlin 的 tips 原文仍在该行的 StorageRow 实参里
    expect(KT).toContain('"网页书源的登录状态与浏览数据将被清除，之后需要重新登录。"');

    const actions = [...(dialog?.querySelectorAll('.cache-dialog__action') ?? [])].map(
      (node) => node.textContent,
    );
    expect(actions).toEqual(['删除', '取消']);

    // 关掉，避免影响后续用例
    await act(async () => {
      dialog?.parentElement?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
    });
    await flush(2);
    expect(page.host.querySelector('.cache-dialog')).toBeNull();
  });

  it('confirmParagraphs() 只拆不抄：主句 + 提示来自 core 的同一串', () => {
    const row: StorageRow = {
      key: 'covers',
      name: '封面图片',
      desc: '书籍与漫画的封面图，删除后无法自动恢复',
      size: 2_048,
      zone: 1,
      deletable: true,
      confirmTip: '书架封面将显示为空白，重新导入对应书籍后才能恢复。',
      countLabel: '共 3 个文件',
    };
    const { head, tip } = confirmParagraphs(row);
    expect(head).toBe('将删除「封面图片」共 3 个文件，约 2 KB。');
    expect(tip).toBe('书架封面将显示为空白，重新导入对应书籍后才能恢复。');
    // 没有 countLabel 时不出现逗号（Kotlin `row.countLabel?.let { "$it，" } ?: ""`）
    const noCount = confirmParagraphs({ ...row, countLabel: null });
    expect(noCount.head).toBe('将删除「封面图片」约 2 KB。');
  });
});

describe('CacheManagementScreen.kt L104-106：行文案是 getter（换语言跟着变）', () => {
  it('切到 EN 后行名与副标题走词表，切回中文恢复', async () => {
    // Kotlin L104-106：`val name get() = tr(rawName)` / `val desc get() = tr(rawDesc)`
    expect(KT).toContain('val name: String get() = com.example.i18n.tr(rawName)');
    expect(KT).toContain('val desc: String get() = com.example.i18n.tr(rawDesc)');

    const before = renderedRows(page.host);
    expect(before.find((row) => row.name === '网页图片缓存')?.desc).toBe(
      '在线书源图片，删除后浏览时自动重新加载',
    );

    await act(async () => {
      setAppLanguage(AppLanguage.EN);
    });
    await flush(4);

    const en = renderedRows(page.host);
    const row = en.find((entry) => entry.name === 'Web image cache');
    expect(row, 'EN 下行名应为词表值').toBeDefined();
    expect(row?.desc).toBe('Online source images — reloaded when you browse');
    expect(en.some((entry) => entry.name === '网页图片缓存')).toBe(false);
    // 分区标题同样过 tr()（Kotlin L592）
    expect(zoneTitles(page.host)).toEqual([
      'Clearable cache',
      'Offline content and personal files',
      'App and settings',
    ]);

    await act(async () => {
      setAppLanguage(AppLanguage.ZH);
    });
    await flush(4);
    expect(renderedRows(page.host).some((entry) => entry.name === '网页图片缓存')).toBe(true);
  });
});

function runtimeRow(key: string): StorageRow {
  return { key, name: '', desc: '', size: 0, zone: 0, deletable: true };
}
