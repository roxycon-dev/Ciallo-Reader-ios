/**
 * sourceManagementSurface.test.tsx —— 书源管理界面的**结构性**回归（审计项 a/b/c/d）。
 *
 * 权威源（快照 `tests/reference/android`，一律经 `androidReference()` 读原文）：
 *
 *   (a) 分组与行内容
 *       `ui/source/SourceManagementScreen.kt` L358-376  分组的构造顺序与标题
 *       `...kt` L1067-1070                             卡头徽标 `"$enabledCount / ${size}"`
 *       `...kt` L1284-1402                             行内容：头像 / 名称 / ID / 登录标签 /
 *                                                      「登录·验证」胶囊 / 「节点」胶囊 / 开关 / 删除
 *   (b) 开关的副作用
 *       `source/SourceViewModel.kt` L109-119           `enableSource` 只转发给 manager
 *       `source/SourceManager.kt`  L146-157            `setSourceEnabled`：落盘 + 两个流 +
 *                                                      关掉当前源时回退 activeSource
 *       —— **不重载引擎、不失效缓存、不重跑登录校验**（L1303-1305 只在 authEpoch 变时重查）
 *   (c) 导入流程与文案
 *       `ui/source/SourceManagementScreen.kt` L566-588 导入方式面板四条路径的文案
 *       `source/SourceViewModel.kt` L146-197           三条路径的 `_importStatus` 文案
 *   (d) 多选动作集
 *       `ui/source/ComicSourceImportSheet.kt` L39-94   默认勾选 / 忙态 / `导入所选（n）`
 *
 * 页面侧一律走**生产装配**（`createSourceManagementIo` + 真实 `SourceManager` + 惰性存储），
 * 不复制任何导入 / 排序语义。
 */

import { readFileSync } from 'node:fs';

import { act } from 'react';
import type { ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { BookSource } from '@core/source/bookSource';
import { createSourceCapabilities } from '@core/source/sourceCapabilities';
import { SourceResult } from '@core/source/sourceResult';
import { SourceManager } from '@core/source/sourceManager';
import type { SourceStorage } from '@core/source/sourceManager';
import { createSourceOrdering } from '@core/source/sourceOrdering';
import type { SourceOrdering } from '@core/source/sourceOrdering';
import {
  SourceGroupCard,
  SourceGroupKind,
  buildSourceGroups,
  type SourceGroup,
} from '@ui/components/source/SourceManagementParts';
import { ComicSourceImportSheet } from '@ui/components/source/ComicSourceImportSheet';
import {
  NULL_SOURCE_IO,
  SourceManagementPage,
  type SourceManagementIo,
} from '@ui/pages/SourceManagementPage';
import { createSourceManagementIo } from '@ui/sourceManagementRuntime';
import { createAppSourceManager } from '@platform/sourceAssembly';
import type { HttpClient } from '@platform/interfaces';
import { JSON_TEMPLATE } from '@ui/components/help/JsonSourceGuideCard';
import type {
  ImportedSourceCandidate,
  ImportedSourceDefinition,
} from '@core/source/js/importedComicSources';
import { importedSourceId } from '@core/source/js/importedComicSources';
import { Toast, hideToast } from '@ui/toast';

import { androidReference } from '../helpers/androidReference';

/* ── Kotlin 原文 ── */

function kt(rel: string): string {
  return readFileSync(androidReference(`app/src/main/java/com/example/${rel}`), 'utf8');
}

const SCREEN = kt('ui/source/SourceManagementScreen.kt');
const VIEW_MODEL = kt('source/SourceViewModel.kt');
const MANAGER = kt('source/SourceManager.kt');
const COMIC_SHEET = kt('ui/source/ComicSourceImportSheet.kt');

/** 取 `start` 到 `end` 之间的原文切片（越界就 fail，防止锚点漂移后静默通过）。 */
function slice(source: string, start: string, end: string): string {
  const from = source.indexOf(start);
  expect(from, `Kotlin 里找不到锚点：${start}`).toBeGreaterThan(-1);
  const to = source.indexOf(end, from + start.length);
  expect(to, `Kotlin 里找不到结束锚点：${end}`).toBeGreaterThan(from);
  return source.slice(from, to);
}

/* ── 挂载工具 ── */

const flags = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
const mounted: { host: HTMLDivElement; root: Root }[] = [];

afterEach(async () => {
  act(() => hideToast());
  // 先复位 react 的 act 环境再卸载：顺序反了会让 `root.unmount()` 在 act 环境外执行
  // （stderr 里那串 “not configured to support act(...)” 就是它）。
  flags.IS_REACT_ACT_ENVIRONMENT = true;
  for (const entry of mounted.splice(0)) {
    await act(async () => {
      entry.root.unmount();
    });
    entry.host.remove();
  }
  delete flags.IS_REACT_ACT_ENVIRONMENT;
  vi.restoreAllMocks();
});

async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function mount(node: ReactNode): Promise<HTMLDivElement> {
  flags.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ host, root });
  await act(async () => {
    root.render(node);
  });
  await settle();
  return host;
}

function click(element: Element | null | undefined): void {
  expect(element, '目标元素应当存在').not.toBeNull();
  act(() => {
    (element as HTMLElement).click();
  });
}

function clickByText(host: HTMLElement, text: string): void {
  const button = [...host.querySelectorAll('button')].find((el) => el.textContent?.includes(text));
  expect(button, `找不到按钮：${text}`).not.toBeUndefined();
  click(button);
}

/* ── 书源替身 ── */

class StubSource extends BookSource {
  readonly capabilities;
  authed = false;

  constructor(
    readonly id: string,
    readonly name: string,
    options: { comic?: boolean; ebook?: boolean; requiresLogin?: boolean } = {},
  ) {
    super();
    this.capabilities = createSourceCapabilities({
      supportComic: options.comic === true,
      supportEbook: options.ebook !== false,
      downloadRequiresLogin: options.requiresLogin === true,
    });
  }

  async search(): Promise<SourceResult<never[]>> {
    return SourceResult.Success([]);
  }

  async getDetail(): Promise<SourceResult<never>> {
    throw new Error('unused');
  }

  async getDownloadInfo(): Promise<SourceResult<never>> {
    throw new Error('unused');
  }

  async login(): Promise<SourceResult<boolean>> {
    return SourceResult.Success(true);
  }

  async logout(): Promise<void> {}

  async isLoggedIn(): Promise<boolean> {
    return this.authed;
  }
}

class MemoryStorage implements SourceStorage {
  readonly sourceStates: Record<string, boolean> = {};
  activeId: string | null = null;

  async getSourceOrdering(): Promise<SourceOrdering> {
    return createSourceOrdering();
  }

  async saveSourceOrdering(): Promise<void> {}

  async getSourceStates(): Promise<Record<string, boolean>> {
    return { ...this.sourceStates };
  }

  async saveSourceState(id: string, enabled: boolean): Promise<void> {
    this.sourceStates[id] = enabled;
  }

  async getActiveSourceId(): Promise<string | null> {
    return this.activeId;
  }

  async saveActiveSourceId(id: string): Promise<void> {
    this.activeId = id;
  }

  async getCustomSourceJsons(): Promise<Record<string, string>> {
    return {};
  }

  async saveCustomSourceJson(): Promise<void> {}

  async removeCustomSourceJson(): Promise<void> {}
}

function groupCardProps(group: SourceGroup, extra: Partial<Parameters<typeof SourceGroupCard>[0]> = {}) {
  return {
    group,
    expanded: true,
    showAll: false,
    onToggleExpand: () => undefined,
    onToggleShowAll: () => undefined,
    activeSourceId: null,
    enabledStates: new Map<string, boolean>(),
    onToggleEnable: () => undefined,
    onOpenLogin: () => undefined,
    onOpenNodeManager: () => undefined,
    onDelete: () => undefined,
    onOpenInfo: () => undefined,
    ...extra,
  } as Parameters<typeof SourceGroupCard>[0];
}

/* ═══════════════════════════════════════════════════════════════════════
 * (a) 分组列表与顺序
 * ═══════════════════════════════════════════════════════════════════════ */

describe('(a) 分组的构造顺序与标题（SourceManagementScreen.kt L363-376）', () => {
  it('Kotlin 的 add(SourceGroup(...)) 依次是 小说/漫画/其他/自定义漫画源/自定义小说源', () => {
    const block = slice(SCREEN, 'val groups: List<SourceGroup> = remember(', '// 折叠 / 「展开其余」状态');
    const titles = [...block.matchAll(/add\(SourceGroup\(\s*([^,]+),/g)].map((match) => match[1]?.trim());
    expect(titles).toEqual([
      'com.example.i18n.tr("小说")',
      'com.example.i18n.tr("漫画")',
      'com.example.i18n.tr("其他")',
      'tr("自定义漫画源")',
      'tr("自定义小说源")',
    ]);
    // 自定义源按漫画 / 小说**拆两张卡**，自定义漫画在前。
    expect(block).toContain('val customComics = customSources.filter { it.isComicSource }');
    expect(block).toContain('val customNovels = customSources.filterNot { it.isComicSource }');
  });

  it('buildSourceGroups 产出同样的五段顺序，且空组不出现', () => {
    const builtinNovel = new StubSource('n1', '小说源');
    const builtinComic = new StubSource('c1', '漫画源', { comic: true });
    const builtinOther = new StubSource('o1', '其他源', { ebook: false });
    const customComic = new StubSource('js_custom_comic', '自定义漫画', { comic: true });
    const customNovel = new StubSource('json_custom_novel', '自定义小说');

    const all: BookSource[] = [builtinNovel, builtinComic, builtinOther, customComic, customNovel];
    const groups = buildSourceGroups(all, [customComic, customNovel]);

    expect(groups.map((group) => group.title)).toEqual([
      '小说',
      '漫画',
      '其他',
      '自定义漫画源',
      '自定义小说源',
    ]);
    expect(groups.map((group) => group.kind)).toEqual([
      SourceGroupKind.NOVEL,
      SourceGroupKind.COMIC,
      SourceGroupKind.OTHER,
      SourceGroupKind.CUSTOM,
      SourceGroupKind.CUSTOM,
    ]);
    // 每张卡里只有自己那一类源（自定义卡不再混装）。
    expect(groups[1]?.sources.map((s) => s.id)).toEqual(['c1']);
    expect(groups[3]?.sources.map((s) => s.id)).toEqual(['js_custom_comic']);
    expect(groups[4]?.sources.map((s) => s.id)).toEqual(['json_custom_novel']);

    // 没有自定义源时两张自定义卡都不出现（「空组不出现」）。
    expect(buildSourceGroups(all, []).map((group) => group.title)).toEqual(['小说', '漫画', '其他']);
  });

  it('自定义源的两张卡顺序固定（漫画在前），与 Kotlin 的 filter / filterNot 一致', () => {
    const customNovel = new StubSource('json_novel', '自定义小说');
    const customComic = new StubSource('js_comic', '自定义漫画', { comic: true });
    // `customSources` 的到达顺序故意与输出顺序相反。
    const groups = buildSourceGroups([customNovel, customComic], [customNovel, customComic]);
    expect(groups.map((group) => group.title)).toEqual(['自定义漫画源', '自定义小说源']);
    expect(groups[0]?.sources.map((s) => s.id)).toEqual(['js_comic']);
    // 只有漫画 / 小说两组时不会凭空冒出空的「自定义」组。
    expect(groups.filter((group) => group.kind === SourceGroupKind.CUSTOM)).toHaveLength(2);
  });
});

/* ═══════════════════════════════════════════════════════════════════════
 * (a) 单行的内容
 * ═══════════════════════════════════════════════════════════════════════ */

describe('(a) 单行的内容（SourceManagementScreen.kt L1284-1402）', () => {
  it('Kotlin 行内只有：名称 / ID（无「ID:」前缀）/ 登录标签 / 胶囊 / 开关 / 删除', () => {
    // 名称 + ID
    expect(SCREEN).toContain('text = source.name,');
    expect(SCREEN).toContain('// 规范：ID 不带「ID:」前缀');
    expect(SCREEN).toContain('text = source.id,');
    // 开关：`AppSwitch(checked = isEnabled, …)`
    expect(SCREEN).toContain('checked = isEnabled,');
    // 删除按钮只在自定义组出现
    expect(SCREEN).toContain('if (isCustom) {');
    expect(SCREEN).toContain('contentDescription = tr("删除书源")');
    // 登录 / 节点胶囊
    expect(SCREEN).toContain('SourceMiniActionChip(text = if (source.id in setOf("js_mycomic", "js_bilimanga", "xbookcn")) tr("验证") else tr("登录"), onClick = onOpenLogin)');
    expect(SCREEN).toContain('SourceMiniActionChip(text = tr("节点"), onClick = onOpenNodeManager)');
    // 禁用态整行 0.55
    expect(SCREEN).toContain('graphicsLayer { alpha = if (isEnabled) 1f else 0.55f }');
  });

  it('渲染出的行：名称、裸 ID、登录标签、开关状态、自定义组才有删除', async () => {
    const needsLogin = new StubSource('odd', '需登录源', { requiresLogin: true });
    const plain = new StubSource('plain', '普通源');
    const group: SourceGroup = {
      title: '小说',
      kind: SourceGroupKind.NOVEL,
      sources: [needsLogin, plain],
    };
    const host = await mount(
      <SourceGroupCard
        {...groupCardProps(group, {
          enabledStates: new Map<string, boolean>([['plain', false]]),
        })}
      />,
    );

    const rows = [...host.querySelectorAll('.source-row')];
    expect(rows).toHaveLength(2);
    expect(rows.map((row) => row.querySelector('.source-row__name')?.textContent)).toEqual([
      '需登录源',
      '普通源',
    ]);
    expect(rows.map((row) => row.querySelector('.source-row__id')?.textContent)).toEqual([
      'odd',
      'plain',
    ]);
    // 标签只在 needsAuth 的行出现（Kotlin L1341 `if (needsAuth)`）。
    expect(rows[0]?.querySelector('.source-row__label')?.textContent).toBe('需登录');
    expect(rows[1]?.querySelector('.source-row__label')).toBeNull();
    // 开关反映 enabledStates（`?: true` 的默认值）。
    expect(rows[0]?.querySelector('[role="switch"]')?.getAttribute('aria-checked')).toBe('true');
    expect(rows[1]?.querySelector('[role="switch"]')?.getAttribute('aria-checked')).toBe('false');
    // 非自定义组没有删除按钮。
    expect(host.querySelector('.source-row__delete')).toBeNull();
    // 徽标 = 已启用 / 总数。
    expect(host.querySelector('.source-count-badge')?.textContent).toBe('1 / 2');
  });

  it('自定义组出现删除按钮，点它把该 source 交给 onDelete', async () => {
    const custom = new StubSource('json_x', '自定义源');
    const group: SourceGroup = {
      title: '自定义小说源',
      kind: SourceGroupKind.CUSTOM,
      sources: [custom],
    };
    const onDelete = vi.fn();
    const host = await mount(
      <SourceGroupCard {...groupCardProps(group, { onDelete })} />,
    );
    const del = host.querySelector('.source-row__delete');
    expect(del?.getAttribute('aria-label')).toBe('删除书源');
    click(del);
    expect(onDelete).toHaveBeenCalledWith(custom);
  });
});

/* ═══════════════════════════════════════════════════════════════════════
 * (b) 开关的副作用
 * ═══════════════════════════════════════════════════════════════════════ */

describe('(b) 开关：只写启用状态，不重载引擎 / 不失效缓存 / 不重跑校验', () => {
  it('Kotlin `enableSource` 只转发 `setSourceEnabled`；后者只落盘 + 刷两个流', () => {
    const enable = slice(VIEW_MODEL, 'fun enableSource(id: String) {', 'fun setActiveSource');
    expect(enable).toContain('sourceManager.setSourceEnabled(id, true)');
    // 没有引擎 / 缓存 / 校验动作。
    for (const forbidden of ['JsSourceRepo', 'refresh', 'reload', 'invalidate', 'isLoggedIn']) {
      expect(enable).not.toContain(forbidden);
    }

    const body = slice(MANAGER, 'suspend fun setSourceEnabled(sourceId: String, enabled: Boolean) {', 'fun getSource(id: String)');
    expect(body).toContain('enabledStatesMap[sourceId] = enabled');
    expect(body).toContain('storage?.saveSourceState(sourceId, enabled)');
    expect(body).toContain('updateFlowsInternal()');
    // 关掉当前源时回退到第一个可用源。
    expect(body).toContain('if (!enabled && _activeSource.value?.id == sourceId) {');
    expect(body).toContain('_activeSource.value = _availableSources.value.firstOrNull()');
    // 依旧没有引擎 / 校验相关调用。
    for (const forbidden of ['JsSourceRepo', 'refresh', 'reload', 'isLoggedIn']) {
      expect(body).not.toContain(forbidden);
    }

    // 登录态只在 `sourceAuthEpoch` 变化时重查（L1303）。
    expect(SCREEN).toContain('LaunchedEffect(source.id, sourceAuthEpoch.intValue) {');
  });

  it('页面：点开关 → 只调 enable/disable + 落盘；activeSource 回退；不碰刷新与登录校验', async () => {
    const storage = new MemoryStorage();
    const manager = new SourceManager(storage);
    const first = new StubSource('a', '源甲');
    const second = new StubSource('b', '源乙');
    await manager.addSource(first);
    await manager.addSource(second);
    await manager.setActiveSource('a');

    const refreshJsSources = vi.fn(async () => undefined);
    const jsComicSource = vi.fn(() => null);
    const registerJsComicSource = vi.fn(async () => undefined);
    const io: SourceManagementIo = {
      ...NULL_SOURCE_IO,
      allSources: async () => manager.allSources.value,
      activeSource: async () => manager.activeSource.value,
      enabledStates: async () => manager.enabledStates.value,
      isCustomSource: async (id) => manager.isCustomSource(id),
      enableSource: async (id) => manager.setSourceEnabled(id, true),
      disableSource: async (id) => manager.setSourceEnabled(id, false),
      refreshJsSources,
      jsComicSource,
      registerJsComicSource,
    };

    const host = await mount(<SourceManagementPage io={io} />);
    expect(manager.activeSource.value?.id).toBe('a');

    const rowA = [...host.querySelectorAll('.source-row')].find(
      (row) => row.querySelector('.source-row__id')?.textContent === 'a',
    );
    click(rowA?.querySelector('[role="switch"]'));
    await settle();

    expect(manager.enabledStates.value.get('a')).toBe(false);
    expect(storage.sourceStates.a).toBe(false);
    // 关掉当前源 → activeSource 回退到第一个可用源（Kotlin L152-155）。
    expect(manager.activeSource.value?.id).toBe('b');
    // 列表重载（Android 是 StateFlow 自己 emit）：行开关跟着变。
    const reloaded = [...host.querySelectorAll('.source-row')].find(
      (row) => row.querySelector('.source-row__id')?.textContent === 'a',
    );
    expect(reloaded?.querySelector('[role="switch"]')?.getAttribute('aria-checked')).toBe('false');
    // 没有任何副作用越界。
    expect(refreshJsSources).not.toHaveBeenCalled();
    expect(jsComicSource).not.toHaveBeenCalled();
    expect(registerJsComicSource).not.toHaveBeenCalled();
    // 源没有被注销（开关 != 删除）。
    expect(manager.allSources.value.map((s) => s.id)).toEqual(['a', 'b']);
  });

  it('关闭再打开：状态是幂等写回，仍不触发刷新', async () => {
    const storage = new MemoryStorage();
    const manager = new SourceManager(storage);
    await manager.addSource(new StubSource('a', '源甲'));

    const refreshJsSources = vi.fn(async () => undefined);
    const io: SourceManagementIo = {
      ...NULL_SOURCE_IO,
      allSources: async () => manager.allSources.value,
      activeSource: async () => manager.activeSource.value,
      enabledStates: async () => manager.enabledStates.value,
      enableSource: async (id) => manager.setSourceEnabled(id, true),
      disableSource: async (id) => manager.setSourceEnabled(id, false),
      refreshJsSources,
    };
    const host = await mount(<SourceManagementPage io={io} />);
    const switchEl = (): Element | null | undefined =>
      host.querySelector('.source-row [role="switch"]');

    click(switchEl());
    await settle();
    expect(manager.enabledStates.value.get('a')).toBe(false);
    click(switchEl());
    await settle();
    expect(manager.enabledStates.value.get('a')).toBe(true);
    expect(refreshJsSources).not.toHaveBeenCalled();
  });
});

/* ═══════════════════════════════════════════════════════════════════════
 * (c) 导入流程与状态文案
 * ═══════════════════════════════════════════════════════════════════════ */

describe('(c) 导入方式面板与状态文案（Screen L566-588 / ViewModel L146-197）', () => {
  it('Kotlin 四条路径的文案，小说 JSON 那条不是「从本地文件导入」', () => {
    const picker = slice(SCREEN, 'if (showImportPicker) {', 'comicImport?.let { preview ->');
    expect(picker).toContain('tr("导入漫画源 JS 文件")');
    expect(picker).toContain('tr("导入小说书源 JSON 文件")');
    expect(picker).toContain('fileLauncher.launch("*/*")');
    expect(picker).toContain('com.example.i18n.tr("粘贴 JSON 配置")');
    expect(picker).toContain('com.example.i18n.tr("网络导入书源")');
    expect(picker).not.toContain('从本地文件导入');
  });

  it('页面：导入面板渲染 Kotlin 的文案，旧文案已消失', async () => {
    const io: SourceManagementIo = { ...NULL_SOURCE_IO };
    const host = await mount(<SourceManagementPage io={io} />);
    click(host.querySelector('.source-import-row'));
    await settle();

    const labels = [...host.querySelectorAll('.source-mgmt-modal-option')].map((el) =>
      el.textContent?.trim(),
    );
    expect(labels).toContain('导入小说书源 JSON 文件');
    expect(labels).toContain('粘贴 JSON 配置');
    expect(labels).toContain('网络导入书源');
    expect(labels).not.toContain('从本地文件导入');
  });

  it('三条路径的失败前缀：`导入失败: …` / `网络导入失败: …`（半角冒号）', () => {
    expect(VIEW_MODEL).toContain('_importStatus.value = "导入失败: ${result.skipped.firstOrNull()?.second ?: "未找到可导入的书源"}"');
    expect(VIEW_MODEL).toContain('_importStatus.value = "网络导入失败: ${result.skipped.firstOrNull()?.second ?: "未找到可导入的书源"}"');
    // 成功文案
    expect(VIEW_MODEL).toContain('val base = "成功导入 ${result.importedCount} 个书源"');
    expect(VIEW_MODEL).toContain('"$base，跳过 ${result.skippedCount} 个（${firstSkipped}）"');
    // 网络导入发出前的进度文案
    expect(VIEW_MODEL).toContain('_importStatus.value = "正在从网络获取书源..."');
    // 失败/错误 → 错误卡，其余 → 中性 Toast
    expect(SCREEN).toContain('if (it.contains("失败") || it.contains("错误")) {');
  });

  it('运行期：坏 JSON → `导入失败: …`；好 JSON → `成功导入 1 个书源`；网络失败 → `网络导入失败: …`', async () => {
    const inertHttp: HttpClient = {
      request: vi.fn(async () => {
        throw new Error('测试不得发起网络请求');
      }),
    };
    const manager = createAppSourceManager(new MemoryStorage(), inertHttp);
    const io = createSourceManagementIo(manager, inertHttp);

    await io.importSourceFromJsonString('{ this is not json');
    const bad = await io.importStatus();
    expect(bad?.startsWith('导入失败: ')).toBe(true);
    expect(bad).not.toContain('成功导入');
    await io.clearImportStatus();

    await io.importSourceFromJsonString(JSON_TEMPLATE);
    expect(await io.importStatus()).toBe('成功导入 1 个书源');
    await io.clearImportStatus();

    await io.importSourceFromUrl('https://example.invalid/sources.json');
    const network = await io.importStatus();
    expect(network?.startsWith('网络导入失败: ')).toBe(true);
    expect(network).not.toContain('成功导入');
  });

  it('页面：选文件导入成功 → 中性 toast 且条目出现（成功文案不被失败分支吞掉）', async () => {
    const inertHttp: HttpClient = {
      request: vi.fn(async () => {
        throw new Error('测试不得发起网络请求');
      }),
    };
    const storage = new MemoryStorage();
    const manager = createAppSourceManager(storage, inertHttp);
    const io = createSourceManagementIo(manager, inertHttp);

    const host = await mount(
      <div>
        <SourceManagementPage io={io} />
        <Toast />
      </div>,
    );
    expect(host.querySelectorAll('.source-row')).toHaveLength(0);

    const input = host.querySelector<HTMLInputElement>('input[aria-label="选择书源文件"]');
    const file = new File([JSON_TEMPLATE], 'sources.json', { type: 'application/json' });
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    await act(async () => {
      input?.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await settle();

    expect(host.querySelector('.toast--ok')?.textContent).toContain('成功导入 1 个书源');
    expect(host.querySelector('[data-testid="app_error_snackbar"]')).toBeNull();
    expect([...host.querySelectorAll('.source-row__name')].map((el) => el.textContent)).toContain(
      '示例漫画源',
    );
  });
});

/* ═══════════════════════════════════════════════════════════════════════
 * (d) 多选动作集
 * ═══════════════════════════════════════════════════════════════════════ */

function definition(key: string, name = '示例漫画', version = '1.0.0'): ImportedSourceDefinition {
  return {
    key,
    name,
    version,
    className: `Demo_${key}`,
    script: `class Demo_${key} extends ComicSource {}`,
    hasAccount: false,
    hasSearch: true,
  };
}

/** `Candidate(fileName, definition, error, installedVersion)`。 */
function candidate(overrides: {
  readonly key: string;
  readonly definition?: ImportedSourceDefinition | null;
  readonly fileName?: string;
  readonly error?: string | null;
  readonly installedVersion?: string | null;
}): ImportedSourceCandidate {
  return {
    fileName: overrides.fileName ?? `${overrides.key}.js`,
    definition:
      overrides.definition === undefined ? definition(overrides.key) : overrides.definition,
    error: overrides.error ?? null,
    installedVersion: overrides.installedVersion ?? null,
  };
}

describe('(d) 多选动作集（ComicSourceImportSheet.kt L39-94）', () => {
  it('Kotlin：忙态只显示进度、没有导入按钮；勾选框只给能解析出定义的候选', () => {
    // 忙态
    expect(COMIC_SHEET).toContain('dismissEnabled = !preview.busy');
    expect(COMIC_SHEET).toContain('if (!preview.busy) {');
    expect(COMIC_SHEET).toContain('if (definition != null) {');
    // 动作按钮：文案带已选数量，空选禁用
    expect(COMIC_SHEET).toContain('tr("导入所选（%d）").format(selected.size)');
    expect(COMIC_SHEET).toContain('enabled = selected.isNotEmpty()');
    // 默认勾选 = 没装过 ∩ 不在现有源里
    expect(COMIC_SHEET).toContain('candidates.filter { it.installedVersion == null }');
    expect(COMIC_SHEET).toContain('.filterNot(existing::containsKey)');
  });

  it('渲染：默认全选可装候选，取消勾选后按钮禁用；坏候选没有勾选框', async () => {
    const candidates: ImportedSourceCandidate[] = [
      candidate({ key: 'one', definition: definition('one', '可用源') }),
      candidate({
        key: 'broken',
        fileName: 'broken.js',
        error: '脚本解析失败',
        definition: null,
      }),
    ];
    const host = await mount(
      <ComicSourceImportSheet
        preview={{ candidates, busy: false, overflow: 0 }}
        existing={new Map()}
        onDismiss={() => undefined}
        onInstall={() => undefined}
      />,
    );

    const checkboxes = [...host.querySelectorAll<HTMLInputElement>('.comic-import__checkbox')];
    expect(checkboxes).toHaveLength(1);
    expect(checkboxes[0]?.checked).toBe(true);

    const installButton = host.querySelector<HTMLButtonElement>('[data-testid="comic-source-import-install"]');
    expect(installButton?.textContent).toContain('导入所选（1）');
    expect(installButton?.disabled).toBe(false);

    await act(async () => {
      checkboxes[0]?.click();
    });
    const afterToggle = host.querySelector<HTMLButtonElement>('[data-testid="comic-source-import-install"]');
    expect(afterToggle?.textContent).toContain('导入所选（0）');
    expect(afterToggle?.disabled).toBe(true);
  });

  it('渲染：忙态只显示进度，导入按钮整个不出现', async () => {
    const host = await mount(
      <ComicSourceImportSheet
        preview={{ candidates: [], busy: true, overflow: 0 }}
        existing={new Map()}
        onDismiss={() => undefined}
        onInstall={() => undefined}
      />,
    );
    expect(host.querySelector('[data-testid="comic-source-import-install"]')).toBeNull();
    expect(host.querySelector('.comic-import__busy-text')?.textContent).toContain('正在识别 JS 文件');
  });

  it('页面：安装按钮把「已勾选的 id 集合」交给运行期，空选点不动', async () => {
    const install = vi.fn(async () => ({ installed: 1, failed: 0 }));
    const io: SourceManagementIo = { ...NULL_SOURCE_IO };
    const host = await mount(
      <div>
        <SourceManagementPage
          io={io}
          comicSourceImportIo={{
            inspect: async () => ({
              candidates: [candidate({ key: 'one', definition: definition('one', '可用源') })],
              overflow: 0,
            }),
            install,
          }}
        />
        <Toast />
      </div>,
    );

    // 打开导入面板 → 点「导入漫画源 JS 文件」行 → 选择器 change。
    click(host.querySelector('.source-import-row'));
    await settle();
    clickByText(host, '导入漫画源 JS 文件');
    await settle();

    const input = host.querySelector<HTMLInputElement>('[data-testid="comic-source-file-input"]');
    const file = new File(['// js'], 'one.js', { type: 'text/javascript' });
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    await act(async () => {
      input?.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await settle();

    const installButton = host.querySelector<HTMLButtonElement>('[data-testid="comic-source-import-install"]');
    expect(installButton?.textContent).toContain('导入所选（1）');
    click(installButton);
    await settle();

    expect(install).toHaveBeenCalledTimes(1);
    const passed = install.mock.calls[0] as unknown as [readonly unknown[], ReadonlySet<string>];
    expect([...passed[1]]).toEqual([importedSourceId('one')]);
  });
});
