/**
 * cacheMgmtPageDialogCopyParity.test.tsx —— 缓存管理页**确认框按钮/正文**与**一键清理按钮文案**的
 * 渲染层对拍（本轮新发现的一处真实错位：确认框的「删除」被多余地 `tr()` 了）。
 *
 * 权威源（只读，经 `tests/helpers/androidReference()` 取 pin 的快照）：
 *   · `app/src/main/java/com/example/ui/CacheManagementScreen.kt`（a9c3baa4）
 *   · `app/src/main/java/com/example/ui/wenku/WenkuGlass.kt`（`WenkuTextButton` 只 `Text(text = text)`）
 *   · `app/src/main/java/com/example/i18n/Strings.kt`（英文词表 / `filesTotal` 格式）
 * 所有期望值都从 Kotlin 源码解析（或用 Kotlin 同款 i18n 函数现算），不在测试里另抄一份文案。
 *
 * 覆盖：
 *   ① 确认框按钮：Kotlin L669 `"删除"` 是**裸字面量**、L673 `tr("取消")` 才翻译 ——
 *      中文/英文两种界面下都逐字对齐（此前英文界面会渲染出 `Delete`，与中文标题/正文拼接）；
 *   ② 确认框正文两段（主句 / 后果次级色）在 EN 下仍按 Kotlin 的裸模板渲染；
 *   ③ `countLabel` 的「共 N 个文件，」拆句（Kotlin L663 的 `countPart`）与 Kotlin `filesTotal` 同格式；
 *   ④ 一键清理按钮的两个文案分支（Kotlin L570-574）：有体积时是**裸串**（EN 下也保持中文前缀），
 *      无体积时走 `tr("清理可再生缓存")`（EN 下翻译）。
 */
import { readFileSync } from 'node:fs';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import { AppLanguage, filesTotal, setAppLanguage } from '@core/i18n';
import {
  formatSize,
  type CacheFileSystemApi,
  type CacheFsNode,
  type CacheLayout,
  type StorageRow,
} from '@core/cache/cacheManagement';
import { CacheManagementPage, confirmParagraphs } from '@ui/pages/CacheManagementPage';
import { androidReference } from '../helpers/androidReference';

const KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/CacheManagementScreen.kt'),
  'utf8',
);
const STRINGS_KT = readFileSync(
  androidReference('app/src/main/java/com/example/i18n/Strings.kt'),
  'utf8',
);
const WENKU_GLASS_KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/wenku/WenkuGlass.kt'),
  'utf8',
);
const PAGE = readFileSync('src/ui/pages/CacheManagementPage.tsx', 'utf8');

/* ── Kotlin 侧解析 ── */

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * `Strings.kt` 里某个中文 key 的英文映射（同一 key 多次出现时取**最后一条**，
 * 与 Kotlin 运行期 `mapOf` 后写覆盖前写一致；与 `cacheMgmtPageCopyParity.test.tsx` 同一口径）。
 */
function kotlinEnglish(key: string): string {
  const pattern = new RegExp(`"${escapeRegExp(key)}"\\s+to\\s+"((?:[^"\\\\]|\\\\.)*)"`, 'g');
  const last = [...STRINGS_KT.matchAll(pattern)].at(-1)?.[1];
  if (last === undefined) throw new Error(`Strings.kt 里没有这个 key 的英文映射：${key}`);
  return last.replace(/\\"/g, '"').replace(/\\\\/g, '\\');
}

/** Kotlin L398-444：`rows += StorageRow("key", "name", "desc", …)`，按源码顺序。 */
function kotlinRows(): Array<{ key: string; name: string; desc: string }> {
  const out: Array<{ key: string; name: string; desc: string }> = [];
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

/* ── 合成文件系统（只 seed 本次断言需要的路径；不碰真实磁盘） ── */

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
 * 盘面：zone 0 六个目标各有内容（一键清理的「有体积」分支），
 * `webview` 与 `mangajanai_models` 是**唯二**会走到确认框的行
 * （其余带 `confirmTip` 的行都在 `DETAIL_FIRST_KEYS` 里，先开明细）。
 */
const SEED: Readonly<Record<string, number>> = {
  'cache/ehimg/a.jpg': 4_096,
  'cache/image_cache/b.jpg': 2_048,
  'cache/comic_image_cache/c.jpg': 1_024,
  'cache/comic_processed_v1/d.jpg': 512,
  'ext/cache/e.bin': 256,
  'cache/temp/f.tmp': 128,
  'files/mangajanai/m.onnx': 8_192,
  'data/app_webview/Cookies': 16,
  // 「个性化文件」这一行只有真扫到定制字体/海报/背景才会出现（core L531-541）。
  // 它是 `deletable: false` 但 `targetsFor` 非空 —— 正是页面画 chevron 的那一类行。
  // 少了它，`mountPage` 等 chevron 会一直超时（此前 8 个用例全部挂在同一个前置上）。
  'files/custom_font.ttf': 64,
};

const ZONE0_TOTAL = 4_096 + 2_048 + 1_024 + 512 + 256 + 128;

/* ── 挂载工具（与同类用例一致：react-dom/client + act） ── */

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

async function mountPage(seed: Readonly<Record<string, number>> = SEED): Promise<Mounted> {
  const host = document.createElement('div');
  document.body.append(host);
  const root: Root = createRoot(host);
  const entry: Mounted = { host, root };
  mounted.push(entry);
  await act(async () => {
    root.render(
      <CacheManagementPage
        fs={createSyntheticFs(seed)}
        layout={syntheticLayout()}
        now={() => 1_000_000}
      />,
    );
  });
  await waitFor(() => host.querySelector('.cache-skeleton') === null, '扫描完成');
  if (Object.keys(seed).length > 0) {
    // 行内「能否点开明细」是扫描后的第二轮异步解析，等它落定再点删除按钮。
    await waitFor(() => host.querySelector('.cache-row') !== null, '渲染出行');
    await waitFor(() => host.querySelector('.cache-row__chevron') !== null, 'targetsFor 解析完成');
  }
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

/* ── DOM 读取 ── */

function rowByName(host: HTMLElement, name: string): Element | null {
  return (
    [...host.querySelectorAll('.cache-row')].find(
      (node) => node.querySelector('.cache-row__name')?.textContent === name,
    ) ?? null
  );
}

async function clickDeleteByName(host: HTMLElement, name: string): Promise<void> {
  const row = rowByName(host, name);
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

function dialogTitle(host: HTMLElement): string {
  return confirmDialog(host)?.querySelector('.cache-dialog__title')?.textContent ?? '';
}

function dialogParagraphs(host: HTMLElement): string[] {
  return [...(confirmDialog(host)?.querySelectorAll('.cache-dialog__body p') ?? [])].map(
    (node) => node.textContent ?? '',
  );
}

function dialogActions(host: HTMLElement): string[] {
  return [...(confirmDialog(host)?.querySelectorAll('.cache-dialog__action') ?? [])].map(
    (node) => node.textContent ?? '',
  );
}

function clearAllButton(host: HTMLElement): HTMLButtonElement | null {
  return host.querySelector<HTMLButtonElement>('.cache-page .app-button');
}

/* ══════════════════════════════════════════════════════════════════════════════
   ① 确认框按钮：Kotlin L669 裸串 / L673 tr —— 源码锚点
   ══════════════════════════════════════════════════════════════════════════════ */

describe('CacheManagementScreen.kt L668-674：确认框两个按钮的翻译口径不同', () => {
  it('Kotlin：删除是裸字面量，取消才过 tr()（WenkuTextButton 内部不查词表）', () => {
    expect(KT).toContain('"删除", onClick = paperDismiss { clearRow(row.key) },');
    expect(KT).toContain('WenkuTextButton(tr("取消"), onClick = paperDismiss {},');
    // Kotlin 里这个按钮**没有** tr("删除")
    expect(KT).not.toContain('tr("删除")');
    // 但词表里确实有 "删除" —— 所以「多翻一层」在英文界面是看得见的错位
    expect(kotlinEnglish('删除')).toBe('Delete');
    // `WenkuTextButton` 只把 text 原样交给 Text，不会二次翻译
    expect(WENKU_GLASS_KT).toContain('text = text,');
  });

  it('页面按 Kotlin 渲染：删除不再是 tr()，取消仍然 tr()', () => {
    expect(PAGE).not.toContain("{tr('删除')}");
    expect(PAGE).not.toContain("tr('删除')");
    expect(PAGE).toContain("{tr('取消')}");
    // 裸串直接作为按钮的文本子节点
    expect(PAGE).toMatch(/删除\s*<\/button>/);
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
   ② 中文确认框（网页浏览数据）：标题 / 两段正文 / 按钮
   ══════════════════════════════════════════════════════════════════════════════ */

describe('CacheManagementScreen.kt L661-676：中文确认框', () => {
  it('标题、两段正文与按钮文案逐字对齐 Kotlin', async () => {
    const page = await mountPage();
    await clickDeleteByName(page.host, '网页浏览数据');

    expect(confirmDialog(page.host)?.getAttribute('role')).toBe('alertdialog');
    expect(dialogTitle(page.host)).toBe('删除「网页浏览数据」');
    // Kotlin L664 的裸模板（countLabel 为 null → 无「，」）
    expect(KT).toContain('Text("将删除「${row.name}」${countPart}约 ${formatSize(row.size)}。")');
    expect(dialogParagraphs(page.host)).toEqual([
      `将删除「网页浏览数据」约 ${formatSize(16)}。`,
      '网页书源的登录状态与浏览数据将被清除，之后需要重新登录。',
    ]);
    expect(KT).toContain('"网页书源的登录状态与浏览数据将被清除，之后需要重新登录。"');
    expect(dialogActions(page.host)).toEqual(['删除', '取消']);
    // 删除按钮是裸串：文本节点里没有任何英文
    expect(dialogActions(page.host)[0]).toBe('删除');
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
   ③ 英文确认框：只有 row.name / confirmTip 走词表，壳与按钮保持 Kotlin 原样
   ══════════════════════════════════════════════════════════════════════════════ */

describe('CacheManagementScreen.kt L662-673：英文界面下确认框', () => {
  it('标题/正文壳是裸串，后果提示与「取消」才翻译；「删除」保持中文', async () => {
    await setLanguage(AppLanguage.EN);
    const page = await mountPage();

    const enName = kotlinEnglish('网页浏览数据');
    await clickDeleteByName(page.host, enName);

    // L662 是裸模板，只有插进去的 row.name（getter → tr）会变
    expect(dialogTitle(page.host)).toBe(`删除「${enName}」`);
    expect(dialogTitle(page.host)).not.toContain('Delete');

    const [head, tip] = dialogParagraphs(page.host);
    expect(head).toBe(`将删除「${enName}」约 ${formatSize(16)}。`);
    expect(tip).toBe(kotlinEnglish('网页书源的登录状态与浏览数据将被清除，之后需要重新登录。'));

    // 这是本轮修掉的错位：L669 裸串 → EN 下仍是「删除」；L673 tr → EN 下是「Cancel」
    expect(dialogActions(page.host)).toEqual(['删除', kotlinEnglish('取消')]);
    expect(kotlinEnglish('取消')).toBe('Cancel');
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
   ④ 另一条会进确认框的行（MangaJaNai 模型）+ countLabel 拆句
   ══════════════════════════════════════════════════════════════════════════════ */

describe('CacheManagementScreen.kt L656-658 / L663：确认框分支与「共 N …」拆句', () => {
  it('MangaJaNai 模型（不在明细优先集合里）走确认框，文案取 Kotlin 实参', async () => {
    const page = await mountPage();
    expect(KT).toContain('row.key in setOf("downloads", "imports", "comics", "covers")');
    expect(KT).toContain('StorageRow("mangajanai_models", "MangaJaNai 模型", "按需下载"');

    await clickDeleteByName(page.host, 'MangaJaNai 模型');
    expect(page.host.querySelector('.cache-detail')).toBeNull();
    expect(dialogTitle(page.host)).toBe('删除「MangaJaNai 模型」');
    // 该行没有 countLabel（Kotlin 第 7 个实参缺省为 null）→ 主句里没有「，」
    expect(dialogParagraphs(page.host)).toEqual([
      `将删除「MangaJaNai 模型」约 ${formatSize(8_192)}。`,
      '再次增强时会重新下载模型。',
    ]);
    expect(KT).toContain('"再次增强时会重新下载模型。"');
  });

  it('countLabel 走 Kotlin `countPart`（"$it，"）且与 filesTotal 同格式', () => {
    expect(KT).toContain('val countPart = row.countLabel?.let { "$it，" } ?: ""');
    // Kotlin `filesTotal` 的中文格式（Strings.kt L160-161）
    expect(STRINGS_KT).toContain('if (!isEnglish) "共 $count 个文件"');

    const row: StorageRow = {
      key: 'downloads',
      name: '离线书籍',
      desc: '下载的书籍原文件，属于你的离线内容',
      size: 16_384,
      zone: 1,
      deletable: true,
      confirmTip: '书架记录仍保留，但删除原文件后无法重新解析；若书源失效，也无法重新下载。',
      countLabel: filesTotal(3),
    };
    expect(filesTotal(3)).toBe('共 3 个文件');
    const { head, tip } = confirmParagraphs(row);
    expect(head).toBe(`将删除「离线书籍」共 3 个文件，约 ${formatSize(16_384)}。`);
    expect(tip).toBe('书架记录仍保留，但删除原文件后无法重新解析；若书源失效，也无法重新下载。');
    // 没有 countLabel 时不出现逗号（Kotlin 的 `?: ""`）
    expect(confirmParagraphs({ ...row, countLabel: null }).head).toBe(
      `将删除「离线书籍」约 ${formatSize(16_384)}。`,
    );
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
   ⑤ 一键清理按钮的文案分支（Kotlin L570-574）
   ══════════════════════════════════════════════════════════════════════════════ */

describe('CacheManagementScreen.kt L570-574：一键清理按钮文案', () => {
  it('Kotlin：有体积那支是裸字面量，无体积那支才 tr()', () => {
    expect(KT).toContain('cacheTotal > 0 -> "清理可再生缓存 · 约 ${formatSize(cacheTotal)}"');
    expect(KT).toContain('else -> tr("清理可再生缓存")');
    expect(KT).not.toContain('tr("清理可再生缓存 · 约');
  });

  it('中文：`清理可再生缓存 · 约 X`，X = zone 0 之和', async () => {
    const page = await mountPage();
    expect(clearAllButton(page.host)?.textContent).toBe(
      `清理可再生缓存 · 约 ${formatSize(ZONE0_TOTAL)}`,
    );
    expect(clearAllButton(page.host)?.disabled).toBe(false);
  });

  it('英文：有体积时仍是 Kotlin 的中文裸串（不做半截翻译）', async () => {
    await setLanguage(AppLanguage.EN);
    const page = await mountPage();
    expect(clearAllButton(page.host)?.textContent).toBe(
      `清理可再生缓存 · 约 ${formatSize(ZONE0_TOTAL)}`,
    );
  });

  it('英文：无体积（空盘）时取词表翻译，与 Kotlin L573 的 tr 一致', async () => {
    await setLanguage(AppLanguage.EN);
    const page = await mountPage({});
    expect(page.host.querySelectorAll('.cache-row')).toHaveLength(0);
    expect(clearAllButton(page.host)?.textContent).toBe(kotlinEnglish('清理可再生缓存'));
    expect(clearAllButton(page.host)?.disabled).toBe(true);
  });

  it('分区标题 0/1/2 与 Kotlin zoneMeta 同序同字（空区整段隐藏）', async () => {
    const page = await mountPage();
    const titles = [...page.host.querySelectorAll('.cache-zone__title')].map(
      (node) => node.textContent ?? '',
    );
    const ktTitles = kotlinZoneTitles();
    expect(ktTitles).toEqual(['可清理缓存', '离线内容与个人文件', '应用与设置']);
    // 本盘面 zone 2 为空，故只应出现 Kotlin 前两条（顺序不变）
    expect(titles).toEqual(ktTitles.slice(0, titles.length));
    expect(titles).toEqual(['可清理缓存', '离线内容与个人文件']);
  });

  it('每行副标题 = Kotlin StorageRow 的第 3 个实参（逐字）', async () => {
    const page = await mountPage();
    const byName = new Map(kotlinRows().map((row) => [row.name, row.desc]));
    const rows = [...page.host.querySelectorAll('.cache-row')];
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      const name = row.querySelector('.cache-row__name')?.textContent ?? '';
      const desc = row.querySelector('.cache-row__desc')?.textContent ?? '';
      expect(byName.get(name), `${name} 的 desc`).toBe(desc);
    }
  });

  it('行序 = Kotlin push 顺序（按本盘面实际出现的行过滤）', async () => {
    const page = await mountPage();
    const rendered = [...page.host.querySelectorAll('.cache-row__name')].map(
      (node) => node.textContent ?? '',
    );
    const expected = kotlinRows()
      .map((row) => row.name)
      .filter((name) => rendered.includes(name));
    expect(rendered).toEqual(expected);
  });
});
