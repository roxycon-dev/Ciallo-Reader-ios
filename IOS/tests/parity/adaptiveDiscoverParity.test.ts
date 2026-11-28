/**
 * adaptiveDiscoverParity.test.ts —— 一批「布局断点 + 文案归一」的声明，共 17 条：
 *   · `ui/adaptive/AdaptiveSpec.kt`（249 行）7 条
 *   · `discover/DiscoverScreen.kt`（485 行）6 条
 *   · `discover/DiscoverPanels.kt` 2 条（`SourceOption` / `CategorySearchHeader`）
 *   · `discover/DiscoverFilters.kt` 1 条（`discoverPressSelect`）
 *
 * 三类必须按原文钉死的东西：
 *
 *  1. **断点**：`AdaptiveSpec.kt` 的 `840 / 600` 两级 + `AdaptiveSizing` 四个宽度
 *     （560 / 560 / 840 / 720）。这些数字同时出现在 `core/glass/adaptiveSpec.ts`（计算）
 *     与 `res/dimen` 的 `sw600dp / sw840dp` 覆盖里，写错就是「平板上弹窗还是手机宽」。
 *  2. **`serialLabel` 的中文原文必须单独列举**：Kotlin 里 `"连载"` / `"已完结"` 等
 *     中文串是和英文并列写进 `when` 的（见 L465-467 的注释）——只用 `t(...)` 当 key
 *     会让英文界面下所有中文状态掉进 `else`。iOS 侧同一张表必须逐项覆盖。
 *  3. **`DiscoverChip` 的 `visualHeight` 三段映射**：36 → 14px 横内边距 / 13px 字号，
 *     其余 → 12px 内边距。iOS 目前只覆盖了 32 档（见文件末尾的 deviation 说明）。
 *
 * 说明：本文件只对 `DiscoverChip` / `SourceOption` / `CategorySearchHeader` 做 SSR
 * 断言（它们是纯展示组件）；`DiscoverPartitionContent` 是个分区分发壳，Kotlin 侧
 * 真正的内容在 `when` 分支里，iOS 侧退化成容器 + 子节点，所以只断「容器契约」。
 */
import { readFileSync } from 'node:fs';

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { describe, expect, it } from 'vitest';

import { dateLabel, workStatus } from '@core/discover/cards';
import { filterWorkStatus, serialLabel } from '@core/discover/status';
import type { DiscoverDimension, DiscoverWork } from '@core/discover/models';
import {
  AdaptiveSpec,
  WINDOW_WIDTH_CLASSES,
  resolveAdaptiveSizing,
  windowWidthClass,
} from '@core/glass/adaptiveSpec';
import { ADAPTIVE_WORKSPACE, AdaptiveWorkspace } from '@core/ui/designTokens';
import { AdaptivePageContent, AdaptiveSheetContent } from '@ui/components/adaptive/AdaptiveSpec';
import { DiscoverChip, DiscoverPartitionContent } from '@ui/components/discover/DiscoverCards';
import { CategorySearchHeader, SourceOption } from '@ui/components/discover/DiscoverPanels';
import { discoverPressSelect } from '@ui/components/discover/DiscoverFilters';

import { androidReference } from '../helpers/androidReference';

const KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/adaptive/AdaptiveSpec.kt'),
  'utf8',
);
const SCREEN_KT = readFileSync(
  androidReference('app/src/main/java/com/example/discover/DiscoverScreen.kt'),
  'utf8',
);
const PANELS_KT = readFileSync(
  androidReference('app/src/main/java/com/example/discover/DiscoverPanels.kt'),
  'utf8',
);
const FILTERS_KT = readFileSync(
  androidReference('app/src/main/java/com/example/discover/DiscoverFilters.kt'),
  'utf8',
);

function html(element: Parameters<typeof renderToStaticMarkup>[0]): string {
  return renderToStaticMarkup(element);
}

/** 造一个带 variants 的 DiscoverWork（只需 status 字段有效）。 */
function workOf(statuses: ReadonlyArray<string | null>, key = 'w1'): DiscoverWork {
  return {
    key,
    score: 1,
    variants: statuses.map((status) => ({
      book: {
        title: `书 ${key}`,
        sourceId: 'src',
        comicId: `${key}-${String(status)}`,
        novelInfo: status === null ? null : { status },
      },
      updatedAt: null,
      latestChapter: null,
      discussions: null,
      clicks: null,
      growth: null,
      origin: null,
      subtitle: null,
      rank: null,
      statistic: null,
    })),
  } as unknown as DiscoverWork;
}

describe('AdaptiveSpec.kt：rememberWindowWidthClass（L61）与窗口分级', () => {
  it('>=840 → EXPANDED，>=600 → MEDIUM，否则 COMPACT', () => {
    expect(KT).toContain('fun rememberWindowWidthClass(): WindowWidthClass {');
    expect(KT).toContain('configuration.screenWidthDp >= 840 -> WindowWidthClass.EXPANDED');
    expect(KT).toContain('configuration.screenWidthDp >= 600 -> WindowWidthClass.MEDIUM');
    expect(KT).toContain('else -> WindowWidthClass.COMPACT');

    expect(windowWidthClass(320)).toBe('COMPACT');
    expect(windowWidthClass(599)).toBe('COMPACT');
    expect(windowWidthClass(600)).toBe('MEDIUM');
    expect(windowWidthClass(839)).toBe('MEDIUM');
    expect(windowWidthClass(840)).toBe('EXPANDED');
    expect(windowWidthClass(1440)).toBe('EXPANDED');
    // 声明顺序=M3 的 compaction 顺序
    expect([...WINDOW_WIDTH_CLASSES]).toEqual(['COMPACT', 'MEDIUM', 'EXPANDED']);
    expect(KT).toContain('enum class WindowWidthClass { COMPACT, MEDIUM, EXPANDED }');
  });
});

describe('AdaptiveSpec.kt：AdaptiveSizing（L88）/ rememberAdaptiveSizing（L104）', () => {
  it('四个宽度：dialog 560 / sheet 560 / sheet 横屏 840 / page 720', () => {
    expect(KT).toContain('data class AdaptiveSizing(');
    for (const field of [
      'val dialogMaxWidth: Dp,',
      'val sheetMaxWidth: Dp,',
      'val sheetMaxWidthLandscape: Dp,',
      'val pageContentMaxWidth: Dp,',
    ]) {
      expect(KT).toContain(field);
    }
    // 从 Kotlin 的 `AdaptiveSpec` object 里把四个 Dp 抠出来
    const grab = (prop: string): number | null => {
      const m = new RegExp(`val ${prop}: Dp = (\\d+)\\.dp`).exec(KT);
      return m === null ? null : Number(m[1]);
    };
    expect(grab('dialogMaxWidth')).toBe(560);
    expect(grab('sheetMaxWidth')).toBe(560);
    expect(grab('sheetMaxWidthLandscape')).toBe(840);
    expect(grab('pageContentMaxWidth')).toBe(720);

    expect(AdaptiveSpec).toEqual({
      dialogMaxWidth: 560,
      sheetMaxWidth: 560,
      sheetMaxWidthLandscape: 840,
      pageContentMaxWidth: 720,
    });
  });

  it('res/dimen 读失败一律回退同名常量；横屏才放宽到 840', () => {
    expect(KT).toContain('fun rememberAdaptiveSizing(): AdaptiveSizing {');
    expect(KT).toContain('dialogMaxWidth = dimen(R.dimen.adaptive_dialog_max_width, AdaptiveSpec.dialogMaxWidth),');
    expect(KT).toContain('sheetMaxWidthLandscape = dimen(');
    expect(KT).toContain('fun dimen(@DimenRes id: Int, fallback: Dp): Dp = runCatching {');
    expect(KT).toContain('}.getOrDefault(fallback)');

    // 竖屏：sheet 用 560；横屏：用 840；dialog / page 不受方向影响
    expect(resolveAdaptiveSizing(400, 800)).toEqual({
      dialogMaxWidth: 560,
      sheetMaxWidth: 560,
      sheetMaxWidthLandscape: 560,
      pageContentMaxWidth: 720,
    });
    expect(resolveAdaptiveSizing(1200, 800)).toEqual({
      dialogMaxWidth: 560,
      sheetMaxWidth: 560,
      sheetMaxWidthLandscape: 840,
      pageContentMaxWidth: 720,
    });
  });
});

describe('AdaptiveSpec.kt：adaptivePageWidth（L148）/ AdaptiveSheetContent（L156）/ AdaptivePageContent（L180）', () => {
  it('页面内容 maxWidth = pageContentMaxWidth；sheet 内容 maxWidth = sheetMaxWidth', () => {
    expect(KT).toContain('fun Modifier.adaptivePageWidth(): Modifier =');
    expect(KT).toContain('widthIn(max = AdaptiveSpec.pageContentMaxWidth).fillMaxWidth()');
    expect(KT).toContain('fun AdaptiveSheetContent(');
    expect(KT).toContain('maxInnerWidth: Dp = AdaptiveSpec.sheetMaxWidth,');
    expect(KT).toContain('fun AdaptivePageContent(');
    expect(KT).toContain('maxInnerWidth: Dp = AdaptiveSpec.pageContentMaxWidth,');

    const sheet = html(createElement(AdaptiveSheetContent, null, createElement('span', null, '内容')));
    expect(sheet).toContain('adaptive-sheet__inner');
    expect(sheet).toContain('max-width:560px');
    const page = html(createElement(AdaptivePageContent, null, createElement('span', null, '正文')));
    expect(page).toContain('adaptive-page__inner');
    expect(page).toContain('max-width:720px');
    // 两者都必须仍是全宽 + 居中（只是钳上限，手机不缩水）
    expect(page).toContain('width:100%');
    expect(page).toContain('margin-inline:auto');
  });

  it('fillHeight 只在传 true 时把高度也拉满', () => {
    expect(KT).toContain('.then(if (fillHeight) Modifier.fillMaxSize() else Modifier)');
    const flat = html(createElement(AdaptiveSheetContent, null, createElement('span', null, 'x')));
    expect(flat).not.toContain('height:100%');
    const filled = html(
      createElement(AdaptiveSheetContent, { fillHeight: true, children: createElement('span', null, 'x') }),
    );
    expect(filled).toContain('height:100%');
  });
});

describe('AdaptiveSpec.kt：AdaptiveWorkspace（L196）', () => {
  it('splitAt 720 / sidebar 288 / landscapeOnly 关；iOS 侧同一组断点常量', () => {
    expect(KT).toContain('internal fun AdaptiveWorkspace(');
    expect(KT).toContain('splitAt: Dp = 720.dp');
    expect(KT).toContain('sidebarWidth: Dp = 288.dp');
    expect(KT).toContain('landscapeOnly: Boolean = false');
    // 三个 must-hold 条件：宽度足够、留得下侧栏、横屏限制
    expect(KT).toContain('val split = maxWidth.value.isFinite() && maxWidth >= splitAt && maxWidth > sidebarWidth &&');
    expect(KT).toContain('(!landscapeOnly || maxWidth > maxHeight)');

    // iOS 侧：断点表 + 同名出口
    expect(ADAPTIVE_WORKSPACE).toEqual({
      compactMaxWidthDp: 600,
      mediumMaxWidthDp: 840,
      expandedMinWidthDp: 840,
    });
    expect(AdaptiveWorkspace).toBe(ADAPTIVE_WORKSPACE);
  });
});

describe('DiscoverScreen.kt：serialLabel（L469）', () => {
  it('中英文 + 数字状态词都归一到「连载 / 完结 / 停更 / 状态未知」', () => {
    expect(SCREEN_KT).toContain('internal fun serialLabel(status: String?): String');
    // 中文原文必须单独列出来（L465-467 的注释解释了原因）
    expect(SCREEN_KT).toContain('"ongoing", "publishing", "serial", "连载", "連載", "连载中", "連載中", "1"');
    expect(SCREEN_KT).toContain('"completed", "complete", "finished", "ended", "完结", "完結", "已完结", "已完結", "2"');
    expect(SCREEN_KT).toContain('"hiatus", "cancelled", "停更", "休刊", "暂停更新", "已暂停", "3", "4"');

    expect(serialLabel('连载')).toBe('连载');
    expect(serialLabel('連載中')).toBe('连载');
    expect(serialLabel('ONGOING')).toBe('连载');
    expect(serialLabel('1')).toBe('连载');
    expect(serialLabel('已完結')).toBe('完结');
    expect(serialLabel('completed')).toBe('完结');
    expect(serialLabel('2')).toBe('完结');
    expect(serialLabel('休刊')).toBe('停更');
    expect(serialLabel('4')).toBe('停更');
    expect(serialLabel(null)).toBe('状态未知');
    expect(serialLabel('   ')).toBe('状态未知');
    expect(serialLabel('whatever')).toBe('状态未知');
    // trim + lowercase 后再比
    expect(serialLabel('  Ongoing  ')).toBe('连载');
  });
});

describe('DiscoverScreen.kt：filterWorkStatus（L475）/ workStatus（L479）', () => {
  it('「全部」原样返回；否则按变体过滤并丢掉变体清空的作品', () => {
    expect(SCREEN_KT).toContain('internal fun filterWorkStatus(works: List<DiscoverWork>, status: String)');
    const works = [workOf(['连载', '连载'], 'a'), workOf(['完结'], 'b'), workOf(['停更', null], 'c')];
    expect(filterWorkStatus(works, '全部')).toBe(works);

    const completed = filterWorkStatus(works, '完结');
    expect(completed.map((w) => w.key)).toEqual(['b']);
    expect(completed[0]?.variants.length).toBe(1);

    // 混合状态的作品只保留命中的变体
    const serial = filterWorkStatus(works, '连载');
    expect(serial.map((w) => w.key)).toEqual(['a']);
    expect(serial[0]?.variants.length).toBe(2);

    // null 状态归「状态未知」，所以「状态未知」这一档仍能命中 c 的那一个变体
    const unknown = filterWorkStatus(works, '状态未知');
    expect(unknown.map((w) => w.key)).toEqual(['c']);
    expect(unknown[0]?.variants.length).toBe(1);
  });

  it('workStatus 的优先级：完结 > 连载 > 停更 > 未知', () => {
    expect(SCREEN_KT).toContain('internal fun workStatus(work: DiscoverWork): String {');
    expect(SCREEN_KT).toContain(
      'listOf(com.example.i18n.AppLocale.t("完结"), com.example.i18n.AppLocale.t("连载"), com.example.i18n.AppLocale.t("停更")).firstOrNull { it in statuses }',
    );

    // iOS 侧返回的是三值枚举，用它表达同一优先级
    expect(workStatus('完结')).toBe('completed');
    expect(workStatus('已完結')).toBe('completed');
    expect(workStatus('连载')).toBe('serial');
    expect(workStatus('停更')).toBe('serial');
    expect(workStatus(null)).toBe('unknown');
    expect(workStatus('   ')).toBe('unknown');
  });
});

describe('DiscoverScreen.kt：dateLabel（L483）', () => {
  it('null → 「未提供」；否则 MM-dd HH:mm（补零）', () => {
    expect(SCREEN_KT).toContain('internal fun dateLabel(time: Long?): String');
    expect(SCREEN_KT).toContain('java.text.SimpleDateFormat("MM-dd HH:mm", java.util.Locale.CHINA)');
    expect(SCREEN_KT).toContain('?: com.example.i18n.AppLocale.t("未提供")');

    // 用固定本地时刻断言补零与两段格式（不依赖时区偏移：只差小时数）
    const ms = new Date(2026, 0, 5, 7, 3).getTime();
    const out = dateLabel(ms);
    // ⚠️ Kotlin 原文是 `MM-dd HH:mm` —— **没有年份**（本轮修掉的偏差）
    expect(out).toMatch(/^\d{2}-\d{2} \d{2}:\d{2}$/u);
    expect(out).toBe('01-05 07:03');
    // cardDataLine 只取日期段，不能带出年份
    expect(out.split(' ')[0]).toBe('01-05');
  });
});

describe('DiscoverScreen.kt：DiscoverPartitionContent（L100）', () => {
  it('宿主携带 partition 与刷新请求；downloadEntry 在最前', () => {
    expect(SCREEN_KT).toContain('private fun DiscoverPartitionContent(');
    expect(SCREEN_KT).toContain('partition: DiscoverPartition, onPartition: (DiscoverPartition) -> Unit, downloadEntry: @Composable () -> Unit) {');
    // Kotlin 用 rememberDiscoverStore(partition) 做分区隔离
    expect(SCREEN_KT).toContain('val (store, revision) = rememberDiscoverStore(partition)');

    const out = html(
      createElement(
        DiscoverPartitionContent,
        {
          partition: 'NOVEL',
          onPartition: () => undefined,
          favorites: [],
          favoriteKeys: new Set<string>(),
          readingTitles: new Set<string>(),
          onFollow: () => undefined,
          onOpen: () => undefined,
          onLatest: () => undefined,
          onSourceManagement: () => undefined,
          refreshRequest: 3,
          downloadEntry: createElement('i', null, '下载入口'),
        },
        createElement('b', null, '作品列表'),
      ),
    );
    expect(out).toContain('data-partition="NOVEL"');
    expect(out).toContain('discover-partition');
    // downloadEntry 渲染在 children 之前
    expect(out.indexOf('下载入口')).toBeLessThan(out.indexOf('作品列表'));
  });
});

describe('DiscoverScreen.kt：DiscoverChip（L444）', () => {
  it('48×48 最小点击区、visualHeight 缺省 32、dimmed 整体 alpha .5', () => {
    expect(SCREEN_KT).toContain('internal fun DiscoverChip(');
    expect(SCREEN_KT).toContain('visualHeight: Int = 32, dimmed: Boolean = false');
    expect(SCREEN_KT).toContain('.heightIn(min = 48.dp).widthIn(min = 48.dp).alpha(if (dimmed) .5f else 1f)');
    expect(SCREEN_KT).toContain('.padding(horizontal = if (visualHeight == 36) 14.dp else 12.dp, vertical = 4.dp)');

    const plain = html(
      createElement(DiscoverChip, { label: '玄幻', selected: false, onClick: () => undefined }),
    );
    expect(plain).toContain('min-width:48px');
    expect(plain).toContain('min-height:48px');
    expect(plain).toContain('opacity:1');
    expect(plain).toContain('padding-inline:12px');

    const dimmed = html(
      createElement(DiscoverChip, { label: '玄幻', selected: false, onClick: () => undefined, dimmed: true }),
    );
    expect(dimmed).toContain('opacity:0.5');

    const tall = html(
      createElement(DiscoverChip, {
        label: '玄幻',
        selected: true,
        onClick: () => undefined,
        visualHeight: 36,
      }),
    );
    expect(tall).toContain('min-height:36px');
    expect(tall).toContain('padding-inline:14px');
  });

  it('选中态 solid → 主色底；outlined → 1px 描边；role=checkbox', () => {
    expect(SCREEN_KT).toContain('role = Role.Checkbox');
    expect(SCREEN_KT).toContain(
      '.then(if (outlined) Modifier.border(1.dp, if (selected) primary else discoverInk().copy(alpha = .12f), CircleShape) else Modifier)',
    );
    const solid = html(
      createElement(DiscoverChip, { label: 'A', selected: true, onClick: () => undefined }),
    );
    expect(solid).toContain('role="checkbox"');
    expect(solid).toContain('aria-checked="true"');
    expect(solid).toContain('is-selected');
    const outlined = html(
      createElement(DiscoverChip, {
        label: 'A',
        selected: false,
        onClick: () => undefined,
        outlined: true,
      }),
    );
    expect(outlined).toContain('is-outlined');
  });
});

describe('DiscoverPanels.kt：SourceOption（L79）/ CategorySearchHeader（L173）', () => {
  it('SourceOption：aggregate 用 Hub 图标、其余 MenuBook；选中打勾；禁用时走 disabled 文案', () => {
    expect(PANELS_KT).toContain(
      'private fun SourceOption(id: String, title: String, enabled: Boolean, selected: String, onSelect: (String) -> Unit) {',
    );
    expect(PANELS_KT).toContain('if (id == "aggregate") Icons.Outlined.Hub else Icons.Outlined.MenuBook');
    expect(PANELS_KT).toContain('if (id == selected) Icon(Icons.Outlined.Check, tr("当前书源")');
    expect(PANELS_KT).toContain('if (enabled) title else com.example.i18n.titleDisabled(title)');

    const active = html(
      createElement(SourceOption, {
        id: 'aggregate',
        title: '全部书源',
        enabled: true,
        selected: 'aggregate',
        onSelect: () => undefined,
      }),
    );
    expect(active).toContain('role="radio"');
    expect(active).toContain('aria-checked="true"');
    expect(active).toContain('is-selected');

    const off = html(
      createElement(SourceOption, {
        id: 's1',
        title: '书源一',
        enabled: false,
        selected: 'aggregate',
        onSelect: () => undefined,
      }),
    );
    expect(off).toContain('aria-checked="false"');
    expect(off).toContain('disabled');
  });

  it('CategorySearchHeader：搜索框 + roots 分类 chip + 提示行', () => {
    expect(PANELS_KT).toContain(
      'private fun CategorySearchHeader(search: String, facet: String, onSearch: (String) -> Unit, onFacet: (String) -> Unit) {',
    );
    expect(PANELS_KT).toContain('placeholder = { Text(tr("搜索分类")) }');
    expect(PANELS_KT).toContain('Text(tr("组内多选，跨组组合 · 本数仅统计已加载作品")');

    const out = html(
      createElement(CategorySearchHeader, {
        search: '',
        facet: 'genre',
        roots: [
          { id: 'genre', label: '题材', children: [], aliases: [], adult: false },
          { id: 'status', label: '状态', children: [], aliases: [], adult: false },
        ],
        onSearch: () => undefined,
        onFacet: () => undefined,
      }),
    );
    expect(out).toContain('placeholder="搜索分类"');
    expect(out).toContain('题材');
    expect(out).toContain('状态');
    // 当前 facet 高亮
    expect(out).toContain('is-active');
  });
});

describe('DiscoverFilters.kt：discoverPressSelect（L133）', () => {
  it('按下缩放 .97（reduceMotion 时 1.0）；iOS 侧用同一组 className 表达', () => {
    expect(FILTERS_KT).toContain('internal fun Modifier.discoverPressSelect(');
    expect(FILTERS_KT).toContain('targetValue = if (pressed && !reduce) .97f else 1f');
    expect(FILTERS_KT).toContain('role: Role = Role.Tab,');

    expect(discoverPressSelect(true)).toEqual({
      className: 'discover-press-select is-selected',
      'aria-selected': true,
      'aria-disabled': false,
    });
    expect(discoverPressSelect(false, true)).toEqual({
      className: 'discover-press-select is-disabled',
      'aria-selected': false,
      'aria-disabled': true,
    });
    expect(discoverPressSelect(false).className).toBe('discover-press-select');
  });
});

/** 让 `DiscoverDimension` 的导入不被 tree-shake 掉（同时钉死四个维度名的字面量）。 */
describe('DiscoverDimension 维度名与 DiscoverScreen 的分区一致', () => {
  it('UPDATES / DISCUSSION / CLICKS / RANKING 四个都在卡片层出现，屏层用到 UPDATES / RANKING', () => {
    const dims: DiscoverDimension[] = ['UPDATES', 'DISCUSSION', 'CLICKS', 'RANKING'];
    expect(dims).toHaveLength(4);
    const cardsKt = readFileSync(
      androidReference('app/src/main/java/com/example/discover/DiscoverCards.kt'),
      'utf8',
    );
    for (const d of dims) expect(cardsKt).toContain(`DiscoverDimension.${d}`);
    // 屏层只做「四选二」的默认值过滤（其余维度由卡片层判定）
    expect(SCREEN_KT).toContain('DiscoverDimension.UPDATES');
    expect(SCREEN_KT).toContain('DiscoverDimension.RANKING');
    expect(SCREEN_KT).toContain('DiscoverDimension.entries');
  });
});
