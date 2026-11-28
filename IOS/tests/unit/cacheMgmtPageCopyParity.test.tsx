/**
 * cacheMgmtPageCopyParity.test.tsx —— 缓存管理页**渲染层**的文案/行序对拍（本轮：确认框标题、
 * 行文案的 getter 语义、原生译文两行、分区标题、一键清理键集合、删除入口分支）。
 *
 * 权威源（只读）：
 *   · `novel-reader/app/src/main/java/com/example/ui/CacheManagementScreen.kt`（a9c3baa4，855 行）
 *   · `novel-reader/app/src/main/java/com/example/i18n/Strings.kt`（英文词表，用于 EN 断言）
 * 两者都经 `tests/helpers/androidReference()` 取（优先测试内 pin 的快照，缺则用同级 checkout）。
 * 所有中文/英文期望值都**从 Kotlin 源码解析**，不在测试里另抄一份，避免「测试和实现一起漂移」。
 *
 * 覆盖任务书点名的五件事里**渲染层**能判定的部分：
 *   ① 行表与行序 —— zone 0/1/2 内的先后顺序（含 iOS 由原生 runtime 补的那两行）；
 *   ② 每行的副标题 —— Kotlin `StorageRow(...)` 的第 3 个实参，逐字；
 *   ③ 一键清理键 —— Kotlin L292 的 6 个 key，用「点击后真的删了哪些路径」验证；
 *   ④ 确认框文案 —— 标题裸模板 + 正文两段（主句/后果）+ 按钮；
 *   ⑤ 分区标题 zoneMetadata 0/1/2 —— 顺序、逐字、随语言切换。
 *
 * 与 `cachePageRowsParity.test.tsx` 的分工：那份用例在 web 目标下 `getMangaTranslationRuntime()`
 * 返回 null，因此**看不到**「漫画译文缓存 / 漫画翻译模型」两行；这里把 runtime 打桩成有数据，
 * 于是行序、副标题、语言切换都能覆盖到这两行（它们正是 iOS 侧唯一「非扫描产生」的行）。
 */
import { readFileSync } from 'node:fs';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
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
} from '@core/cache/cacheManagement';
import { CacheManagementPage } from '@ui/pages/CacheManagementPage';
import { androidReference } from '../helpers/androidReference';

const KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/CacheManagementScreen.kt'),
  'utf8',
);
const STRINGS_KT = readFileSync(
  androidReference('app/src/main/java/com/example/i18n/Strings.kt'),
  'utf8',
);
const PAGE = readFileSync('src/ui/pages/CacheManagementPage.tsx', 'utf8');

/* ── 原生译文 runtime 的打桩（两行的来源，见页面 scanTrigger 的 effect） ── */

const runtimeStub = vi.hoisted(() => ({
  cacheEntries: [
    { file: 'p1.json', size: 3_000, label: '原文 → 译文', sublabel: '4 个气泡区域' },
    { file: 'p2.json', size: 2_000, label: '第二页', sublabel: '2 个气泡区域' },
  ],
  modelEntries: [
    { file: 'model-bundle', size: 50_000, label: 'OCR 与气泡识别模型', sublabel: '已下载' },
  ],
}));

vi.mock('@platform/ios-native/mangaTranslationRuntime', () => ({
  getMangaTranslationRuntime: () => ({
    refreshStorage: async () => undefined,
    listCacheEntries: async () => runtimeStub.cacheEntries,
    listModelEntries: () => runtimeStub.modelEntries,
    deleteCacheEntries: async () => undefined,
    removeModels: async () => undefined,
  }),
}));

const TR_CACHE_BYTES = 3_000 + 2_000;
const TR_MODEL_BYTES = 50_000;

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
  const m =
    /val zoneMeta = listOf\(\s*0 to tr\("([^"]+)"\),\s*1 to tr\("([^"]+)"\),\s*2 to tr\("([^"]+)"\)\s*\)/.exec(
      KT,
    );
  return m === null ? [] : [m[1] ?? '', m[2] ?? '', m[3] ?? ''];
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * `Strings.kt` 里某个中文 key 的英文映射。
 *
 * Kotlin 的 `EN` 是 `mapOf(...)`，同一个 key 在文件里出现多次时**后面的覆盖前面的**
 * （例如 `应用与设置` 先映射成 `App & settings`，后面又映射成 `App and settings`），
 * 所以这里取**最后一条**，与 Kotlin 运行期取到的值一致。
 */
function kotlinEnglish(key: string): string {
  // 值可能换行到下一行（`"key" to\n    "value"`），所以 `to` 与字符串之间允许空白
  const pattern = new RegExp(`"${escapeRegExp(key)}"\\s+to\\s+"((?:[^"\\\\]|\\\\.)*)"`, 'g');
  const found = [...STRINGS_KT.matchAll(pattern)];
  const last = found.at(-1)?.[1];
  if (last === undefined) throw new Error(`Strings.kt 里没有这个 key 的英文映射：${key}`);
  return last.replace(/\\"/g, '"').replace(/\\\\/g, '\\');
}

/** Kotlin L292 `val keys = listOf(…)` 的字面量（一键清理的键集合）。 */
function kotlinOneTapKeys(): string[] {
  const m = /val keys = listOf\(([^)]+)\)/.exec(KT);
  if (m?.[1] === undefined) throw new Error('clearAllCache 的 keys 未找到');
  return [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1] ?? '');
}

/* ── 合成文件系统（只有 seed 列出的路径存在；记录被删过的路径） ── */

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

interface SyntheticFs {
  readonly fs: CacheFileSystemApi;
  /** 每一次 `deleteRecursively` 的目标，按调用顺序。 */
  readonly deleted: string[];
}

function createSyntheticFs(seed: Readonly<Record<string, number>>): SyntheticFs {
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

  const deleted: string[] = [];

  const deleteRecursively = async (path: string): Promise<void> => {
    deleted.push(path);
    if (!files.delete(path)) dirs.delete(path);
    for (const child of childrenOf(path)) await deleteRecursively(child);
  };

  return {
    deleted,
    fs: {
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
    },
  };
}

/**
 * 合成盘面：每个区都有行，且 zone 0 的 6 个一键清理目标各有内容；
 * `files/downloads` / `files/comics_1` 用来证明一键清理没碰离线内容。
 */
const SEED: Readonly<Record<string, number>> = {
  'cache/ehimg/a.jpg': 4_096,
  'cache/image_cache/b.jpg': 2_048,
  'cache/comic_image_cache/c.jpg': 1_024,
  'cache/comic_processed_v1/d.jpg': 512,
  'ext/cache/e.bin': 256,
  'cache/temp/f.tmp': 128,
  'files/mangajanai/m.onnx': 8_192,
  'files/downloads/book.epub': 16_384,
  'files/imports/x.epub': 32,
  'files/comics_1/p.jpg': 2_048,
  'files/comic_covers/cc.jpg': 64,
  'data/app_webview/Cookies': 16,
  'files/custom_font.ttf': 8,
  'files/epub_images/1.jpg': 4,
  'files/js_sources/a.js': 2,
  'files/novel_reader_backup.json': 2,
  'data/databases/app.db': 1_024,
  'files/leftover.dat': 1,
};

/* ── 挂载工具（同 tests/unit/cachePageRowsParity.test.tsx：react-dom/client + act） ── */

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
  readonly deleted: string[];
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

async function mountPage(): Promise<Mounted> {
  const host = document.createElement('div');
  document.body.append(host);
  const root: Root = createRoot(host);
  const { fs, deleted } = createSyntheticFs(SEED);
  const entry: Mounted = { host, root, deleted };
  mounted.push(entry);
  await act(async () => {
    root.render(<CacheManagementPage fs={fs} layout={syntheticLayout()} now={() => 1_000_000} />);
  });
  await waitFor(
    () =>
      host.querySelectorAll('.cache-row').length > 0 && host.querySelector('.cache-skeleton') === null,
    '扫描完成并渲染出行',
  );
  // 行内「能否点开明细」是扫描后的第二轮异步解析，等它落定再点删除按钮。
  await waitFor(() => host.querySelector('.cache-row__chevron') !== null, 'targetsFor 解析完成');
  return entry;
}

async function setLanguage(language: AppLanguage): Promise<void> {
  await act(async () => {
    setAppLanguage(language);
  });
  await flush(4);
}

afterEach(async () => {
  for (const entry of mounted.splice(0)) {
    act(() => {
      entry.root.unmount();
    });
    entry.host.remove();
  }
  // 语言是模块级单值，用例之间必须复位，否则后面的用例会在英文界面下渲染
  await setLanguage(AppLanguage.ZH);
});

interface RenderedRow {
  readonly name: string;
  readonly desc: string;
  readonly size: string;
  readonly zone: string;
}

function renderedRows(host: HTMLElement): RenderedRow[] {
  const out: RenderedRow[] = [];
  for (const zone of host.querySelectorAll('.cache-zone')) {
    const zoneTitle = zone.querySelector('.cache-zone__title')?.textContent ?? '';
    for (const row of zone.querySelectorAll('.cache-row')) {
      out.push({
        name: row.querySelector('.cache-row__name')?.textContent ?? '',
        desc: row.querySelector('.cache-row__desc')?.textContent ?? '',
        size: row.querySelector('.cache-row__size')?.textContent ?? '',
        zone: zoneTitle,
      });
    }
  }
  return out;
}

function zoneTitles(host: HTMLElement): string[] {
  return [...host.querySelectorAll('.cache-zone__title')].map((n) => n.textContent ?? '');
}

async function clickDeleteByName(host: HTMLElement, name: string): Promise<void> {
  const row = [...host.querySelectorAll('.cache-row')].find(
    (node) => node.querySelector('.cache-row__name')?.textContent === name,
  );
  const button = row?.querySelector<HTMLButtonElement>('.cache-row__del');
  expect(button, `${name} 行应当有删除按钮`).toBeTruthy();
  await act(async () => {
    button?.click();
  });
  await flush(4);
}

function confirmDialog(host: HTMLElement): HTMLElement | null {
  return host.querySelector<HTMLElement>('.cache-dialog');
}

function confirmParagraphs(host: HTMLElement): string[] {
  return [...(host.querySelectorAll('.cache-dialog__body p') ?? [])].map((n) => n.textContent ?? '');
}

/* ══════════════════════════════════════════════════════════════════════════════
   ① 确认框标题：Kotlin L662 是裸插值串（没有 tr()）
   ══════════════════════════════════════════════════════════════════════════════ */

describe('CacheManagementScreen.kt L662-665：确认框标题与正文', () => {
  it('Kotlin 侧标题/正文都是裸插值串（不带 tr），iOS 不得只翻译半句', () => {
    expect(KT).toContain('WenkuActionSheet("删除「${row.name}」", onDismiss = { confirmRow = null })');
    // 标题这一行**没有** tr(...)：它是模板串，Kotlin 不查词表
    expect(KT).not.toContain('tr("删除「');
    expect(KT).toContain('Text("将删除「${row.name}」${countPart}约 ${formatSize(row.size)}。")');
    // 英文词表里确实存在半句 key（Strings.kt:1877），这正是「半截翻译」的来源
    expect(STRINGS_KT).toContain('"删除「" to "Delete \\""');
    expect(kotlinEnglish('删除「')).toBe('Delete "');
    // 页面不再拿这个半句 key 去拼标题：标题是一整条模板串（与 Kotlin 同形）
    expect(PAGE).toContain('<h3 className="cache-dialog__title">{`删除「${storageRowName(confirmRow)}」`}</h3>');
  });

  it('中文：标题「删除「网页浏览数据」」+ 两段正文（主句 / 后果次级色）', async () => {
    const page = await mountPage();
    await clickDeleteByName(page.host, '网页浏览数据');

    const dialog = confirmDialog(page.host);
    expect(dialog).not.toBeNull();
    expect(dialog?.getAttribute('role')).toBe('alertdialog');
    expect(dialog?.querySelector('.cache-dialog__title')?.textContent).toBe('删除「网页浏览数据」');

    const [head, tip] = confirmParagraphs(page.host);
    expect(head).toBe('将删除「网页浏览数据」约 16 B。');
    // 后果提示的原文就在 Kotlin 的 StorageRow 实参里
    expect(KT).toContain('"网页书源的登录状态与浏览数据将被清除，之后需要重新登录。"');
    expect(tip).toBe('网页书源的登录状态与浏览数据将被清除，之后需要重新登录。');
    expect([...(dialog?.querySelectorAll('.cache-dialog__action') ?? [])].map((n) => n.textContent)).toEqual(
      ['删除', '取消'],
    );
  });

  it('英文：标题仍是 Kotlin 那一串（不出现 `Delete "…」` 这种半英文引号）', async () => {
    const page = await mountPage();
    await clickDeleteByName(page.host, '网页浏览数据');
    await setLanguage(AppLanguage.EN);

    // Kotlin L662 插的是 `row.name`，而 name 是 `tr(rawName)` getter —— 行名本身会翻译，
    // 只有「删除「…」」这层壳是裸模板。iOS 照此渲染：壳不翻译、名字翻译。
    const enName = kotlinEnglish('网页浏览数据');
    const title = confirmDialog(page.host)?.querySelector('.cache-dialog__title')?.textContent ?? '';
    expect(title).toBe(`删除「${enName}」`);
    expect(title).not.toContain('Delete');
    // 英文下 `"` 与 `」` 不能混着出现：要么整串中文壳，要么壳也跟着翻（后者就是 bug）
    expect(title.includes('"') && title.includes('」')).toBe(false);

    // 正文主句同 Kotlin 一样是裸串（只有插进去的名字/大小会变）；后果提示走 getter 的英文映射
    const [head, tip] = confirmParagraphs(page.host);
    expect(head).toBe(`将删除「${enName}」约 16 B。`);
    expect(tip).toBe(kotlinEnglish('网页书源的登录状态与浏览数据将被清除，之后需要重新登录。'));
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
   ② 行表 / 行序 / 副标题（含原生 runtime 的两行）
   ══════════════════════════════════════════════════════════════════════════════ */

describe('CacheManagementScreen.kt L398-444：行序与副标题（渲染层）', () => {
  it('21 条 Kotlin StorageRow 的 key/name/desc 都解析得出来', () => {
    const rows = kotlinRows();
    expect(rows).toHaveLength(21);
    expect(rows.map((row) => row.key).slice(0, 6)).toEqual([
      'ehimg',
      'image_cache',
      'comic_image_cache',
      'comic_processed',
      'external_cache',
      'temp',
    ]);
  });

  it('渲染顺序 = Kotlin push 顺序；zone 1 首行是漫画译文缓存、第三行是漫画翻译模型', async () => {
    const page = await mountPage();
    const rows = renderedRows(page.host);
    const rendered = new Set(rows.map((row) => row.name));
    // 原生 runtime 两行这次真的出现了（web 下 getMangaTranslationRuntime() 返回 null 时看不到）
    expect(rendered.has('漫画译文缓存')).toBe(true);
    expect(rendered.has('漫画翻译模型')).toBe(true);

    const expected = kotlinRows()
      .map((row) => row.name)
      .filter((name) => rendered.has(name));
    expect(rows.map((row) => row.name)).toEqual(expected);

    const zone1 = kotlinZoneTitles()[1] ?? '';
    const zone1Names = rows.filter((row) => row.zone === zone1).map((row) => row.name);
    expect(zone1Names.slice(0, 3)).toEqual(['漫画译文缓存', 'MangaJaNai 模型', '漫画翻译模型']);
    expect(zone1Names).toContain('离线书籍');

    // Kotlin L412-421：两行的名字/副标题/后果提示都是**原文**，翻译在读取时发生
    expect(PAGE).toContain("name: '漫画译文缓存'");
    expect(PAGE).toContain("name: '漫画翻译模型'");
  });

  it('每行副标题 = Kotlin StorageRow 第 3 个实参（逐字，含原生两行）', async () => {
    const page = await mountPage();
    const byName = new Map(kotlinRows().map((row) => [row.name, row.desc]));
    for (const row of renderedRows(page.host)) {
      expect(byName.get(row.name), `${row.name} 的 desc`).toBe(row.desc);
    }
    // 两行由页面自己 push，Kotlin 原文仍要逐字一致
    const tr = renderedRows(page.host).find((row) => row.name === '漫画译文缓存');
    expect(tr?.desc).toBe('已翻译页面；清理后需要重新翻译');
    expect(tr?.size).toBe(formatSize(TR_CACHE_BYTES));
    const models = renderedRows(page.host).find((row) => row.name === '漫画翻译模型');
    expect(models?.desc).toBe('离线模型；清理后需要重新下载');
    expect(models?.size).toBe(formatSize(TR_MODEL_BYTES));
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
   ③ 行文案是 getter：换语言整页跟着变（Kotlin L104-106）
   ══════════════════════════════════════════════════════════════════════════════ */

describe('CacheManagementScreen.kt L104-106：行文案 getter', () => {
  it('Kotlin 用 getter 存原文；iOS 存原文并在渲染期 tr（源码锚点）', () => {
    expect(KT).toContain('val name: String get() = com.example.i18n.tr(rawName)');
    expect(KT).toContain('val desc: String get() = com.example.i18n.tr(rawDesc)');
    expect(KT).toContain('val confirmTip: String? get() = rawConfirmTip?.let { com.example.i18n.tr(it) }');
    // 页面订阅语言状态（否则 setAppLanguage 之后不重渲染，文案停在旧语言）
    expect(PAGE).toContain('useSyncExternalStore(subscribeAppLanguage, getAppLanguage, getAppLanguage)');
  });

  it('切到 EN 再切回中文：行名/副标题（含原生两行）都跟着变回来', async () => {
    await setLanguage(AppLanguage.EN);
    const page = await mountPage();

    const enRows = renderedRows(page.host);
    const enTr = enRows.find((row) => row.name === kotlinEnglish('漫画译文缓存'));
    expect(enTr, 'EN 下漫画译文缓存的行名应取 Strings.kt 映射').toBeDefined();
    expect(enTr?.desc).toBe(kotlinEnglish('已翻译页面；清理后需要重新翻译'));
    const enWeb = enRows.find((row) => row.name === kotlinEnglish('网页图片缓存'));
    expect(enWeb?.desc).toBe(kotlinEnglish('在线书源图片，删除后浏览时自动重新加载'));

    await setLanguage(AppLanguage.ZH);

    const zhRows = renderedRows(page.host);
    // 这两行是**扫描期**建的对象；若在 push 时就 tr 过，切回中文会永远停在英文
    expect(zhRows.find((row) => row.name === '漫画译文缓存')?.desc).toBe(
      '已翻译页面；清理后需要重新翻译',
    );
    expect(zhRows.find((row) => row.name === '漫画翻译模型')?.desc).toBe(
      '离线模型；清理后需要重新下载',
    );
    expect(zhRows.some((row) => row.name === '网页图片缓存')).toBe(true);
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
   ④ 分区标题 zoneMetadata 0/1/2（Kotlin L592）
   ══════════════════════════════════════════════════════════════════════════════ */

describe('CacheManagementScreen.kt L592：分区标题 0/1/2', () => {
  it('Kotlin zoneMeta 三条标题与 ZONE_META 同序同字', () => {
    expect(kotlinZoneTitles()).toEqual(['可清理缓存', '离线内容与个人文件', '应用与设置']);
    expect(kotlinZoneTitles()).toEqual(ZONE_META.map(([, title]) => title));
  });

  it('中文渲染三条标题；英文取 Strings.kt 的最后一条映射（后定义覆盖先定义）', async () => {
    const page = await mountPage();
    expect(zoneTitles(page.host)).toEqual(kotlinZoneTitles());

    await setLanguage(AppLanguage.EN);
    expect(zoneTitles(page.host)).toEqual(kotlinZoneTitles().map(kotlinEnglish));

    await setLanguage(AppLanguage.ZH);
    expect(zoneTitles(page.host)).toEqual(kotlinZoneTitles());
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
   ⑤ 一键清理的键集合（Kotlin L292），用「真的删了哪些路径」验证
   ══════════════════════════════════════════════════════════════════════════════ */

describe('CacheManagementScreen.kt L286-309：一键清理只动可再生的 6 个 key', () => {
  it('Kotlin L292 的 6 个 key 与 ONE_TAP_CACHE_KEYS 一致', () => {
    expect(kotlinOneTapKeys()).toEqual([
      'ehimg',
      'image_cache',
      'comic_image_cache',
      'comic_processed',
      'external_cache',
      'temp',
    ]);
    expect(kotlinOneTapKeys()).toEqual([...ONE_TAP_CACHE_KEYS]);
  });

  it('点一键清理：删的是 zone 0 的 6 个目标，离线书籍/漫画一个都不碰', async () => {
    const page = await mountPage();
    const button = page.host.querySelector<HTMLButtonElement>('.cache-page .app-button');
    expect(button?.disabled).toBe(false);
    await act(async () => {
      button?.click();
    });
    await flush(10);

    const deleted = new Set(page.deleted);
    for (const path of [
      'cache/ehimg',
      'cache/image_cache',
      'cache/comic_image_cache',
      'cache/comic_processed_v1',
      'ext/cache',
      'cache/temp',
    ]) {
      expect(deleted.has(path), `应当删掉 ${path}`).toBe(true);
    }
    for (const path of page.deleted) {
      expect(path.startsWith('files/downloads'), `一键清理不该碰 ${path}`).toBe(false);
      expect(path.startsWith('files/comics_'), `一键清理不该碰 ${path}`).toBe(false);
      expect(path.startsWith('files/mangajanai'), `一键清理不该碰 ${path}`).toBe(false);
      expect(path.startsWith('data/databases'), `一键清理不该碰 ${path}`).toBe(false);
    }
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
   ⑥ 删除入口的三个分支（Kotlin L656-658）
   ══════════════════════════════════════════════════════════════════════════════ */

describe('CacheManagementScreen.kt L656-658：行内删除走哪个面板', () => {
  it('带 confirmTip 的用户数据行先弹确认框（网页浏览数据）', async () => {
    const page = await mountPage();
    await clickDeleteByName(page.host, '网页浏览数据');
    expect(confirmDialog(page.host)).not.toBeNull();
    expect(page.host.querySelector('.cache-detail')).toBeNull();
  });

  it('明细优先的四类 key 直接开明细（离线漫画），不带确认框', async () => {
    const page = await mountPage();
    expect(KT).toContain('row.key in setOf("downloads", "imports", "comics", "covers")');
    await clickDeleteByName(page.host, '离线漫画');
    await flush(6);
    expect(page.host.querySelector('.cache-detail')).not.toBeNull();
    expect(confirmDialog(page.host)).toBeNull();
  });

  it('原生译文两行按平台适配开明细（core 的 clearRow 删不到原生数据，故不进确认框）', async () => {
    const page = await mountPage();
    await clickDeleteByName(page.host, '漫画译文缓存');
    await flush(6);
    expect(page.host.querySelector('.cache-detail')).not.toBeNull();
    expect(confirmDialog(page.host)).toBeNull();
    // 适配点写在页面里，别让后来的人以为这是忘了抄 Kotlin
    expect(PAGE).toContain('平台适配');
  });
});
