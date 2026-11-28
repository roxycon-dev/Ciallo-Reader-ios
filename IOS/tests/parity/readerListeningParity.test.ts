/**
 * readerListeningParity.test.ts —— 阅读器 / 听书一族的 14 条 `named` 声明：
 *   · `data/ListeningChapter.kt`（43 行）5 条
 *   · `ui/ReaderScreen.kt`（5027 行）5 条
 *   · `ui/ReaderProgressEffect.kt`（39 行）2 条
 *   · `ui/reader/TouchZoneEditor.kt`（388 行）2 条
 *
 * 这一族里最容易「看起来对、其实错」的三处：
 *
 *  1. `spokenParagraphs` 的偏移按**原始行**算（`line.range.first` / `last + 1`），
 *     `[IMG:…]` 只从朗读文本里剥掉、不影响偏移；否则图片后面的段落全部前移。
 *  2. `paragraphAt` 用 `binarySearchBy` 的**插入点语义**：未命中返回 `-index - 2`，
 *     再 `coerceAtLeast(0)`（正文开头之前的偏移落在第 0 段）。
 *  3. `ReaderScrollProgressEffect` 的 `delay(1_500)` 是**每次滚动重置**（`collectLatest`），
 *     不是固定节流；写成 `throttle` 会丢掉最后一帧的位置。
 *
 * 私有 Composable（`BookmarkHangingRibbon` / `RenderSinglePage` / `ReaderThemePreviewCard` /
 * `ReaderPageModeChip` / `ReaderFontOptionRow` / `ActionChoices` / `SwipeCalibrationArt`）
 * 在 iOS 侧是 `ReaderPage.tsx` / `TouchZoneEditor.tsx` 的内部函数或纯常量，
 * 因此断言「Kotlin 原文片段」+「iOS 侧对应常量 / CSS / 源码」两侧同时成立。
 */
import { readFileSync } from 'node:fs';

import { describe, expect, it, vi } from 'vitest';

import {
  READER_PROGRESS_DEBOUNCE_MS,
  readerScrollTopVisible,
  scheduleReaderProgressSave,
} from '@core/components/cardDent';
import {
  LISTENING_INLINE_IMAGE,
  LISTENING_PARAGRAPH_LINE,
  paragraphAt,
  paragraphLine,
  formatNovelReadingText,
  spokenParagraphs,
} from '@core/data/listeningChapter';
import {
  CUSTOM_FONT_INDEX,
  READER_THEME_PREVIEWS,
  READING_FONT_FAMILIES,
  readingFontFamilyCss,
  readingFontName,
} from '@core/reader/readerScreenLogic';

import { androidReference } from '../helpers/androidReference';

const LISTEN_KT = readFileSync(
  androidReference('app/src/main/java/com/example/data/ListeningChapter.kt'),
  'utf8',
);
const SCREEN_KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/ReaderScreen.kt'),
  'utf8',
);
const PROGRESS_KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/ReaderProgressEffect.kt'),
  'utf8',
);
const TOUCH_KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/reader/TouchZoneEditor.kt'),
  'utf8',
);
const TOUCH_SRC = readFileSync('src/ui/components/reader/TouchZoneEditor.tsx', 'utf8');
const READER_SRC = readFileSync('src/ui/pages/ReaderPage.tsx', 'utf8');
const READER_CSS = readFileSync('src/styles/reader.css', 'utf8');

function cssBlock(selector: string): string {
  const at = READER_CSS.indexOf(`${selector} {`);
  expect(at, `reader.css 缺 ${selector}`).toBeGreaterThan(-1);
  return READER_CSS.slice(at, READER_CSS.indexOf('}', at) + 1);
}

describe('ListeningChapter.kt：SpokenParagraph（L3）', () => {
  it('三个字段 text / start / end，且是半开区间', () => {
    expect(LISTEN_KT).toContain(
      'data class SpokenParagraph(val text: String, val start: Int, val end: Int)',
    );
    const content = '第一段\n第二段';
    const paras = spokenParagraphs(content);
    expect(paras).toEqual([
      { text: '第一段', start: 0, end: 3 },
      { text: '第二段', start: 4, end: 7 },
    ]);
    // end 是 `range.last + 1`（半开），切片正好还原原文
    expect(content.slice(paras[1]?.start, paras[1]?.end)).toBe('第二段');
  });
});

describe('ListeningChapter.kt：inlineImage（L25）/ paragraphLine（L26）', () => {
  it('两个正则的原文一致；`[IMG:…]` 不进朗读文本但**不吃掉偏移**', () => {
    expect(LISTEN_KT).toContain('private val inlineImage = Regex("\\\\[IMG:[^\\\\]]*]")');
    expect(LISTEN_KT).toContain('private val paragraphLine = Regex("[^\\\\r\\\\n]+")');

    // 同一份语义的正则（`paragraphLine` 不带 g，可重复 exec）
    expect('a[IMG:x.png]b'.replace(LISTENING_INLINE_IMAGE, '')).toBe('ab');
    expect(paragraphLine.exec('一行\n两行')?.[0]).toBe('一行');
    expect([...'一行\n两行'.matchAll(LISTENING_PARAGRAPH_LINE)].map((m) => m[0])).toEqual([
      '一行',
      '两行',
    ]);

    const content = '开头\n[IMG:/a.png]\n正文';
    const paras = spokenParagraphs(content);
    // 纯图片行被整段丢弃
    expect(paras.map((p) => p.text)).toEqual(['开头', '正文']);
    // 第三段起点仍是原文里「正文」的位置（图片标记算进偏移）
    expect(content.indexOf('正文')).toBe(16);
    expect(paras[1]?.start).toBe(content.indexOf('正文'));
  });
});

describe('ListeningChapter.kt：spokenParagraphs（L28）', () => {
  it('逐行 trim；空行丢弃；行内图片剥掉后仍保留原文区间', () => {
    expect(LISTEN_KT).toContain('internal fun spokenParagraphs(content: String): List<SpokenParagraph> =');
    expect(LISTEN_KT).toContain('if (speech.isEmpty()) null else SpokenParagraph(speech, line.range.first, line.range.last + 1)');

    expect(spokenParagraphs('')).toEqual([]);
    expect(spokenParagraphs('   \n  \n')).toEqual([]);
    const mixed = spokenParagraphs(' 甲 \n\n乙[IMG:p]尾');
    expect(mixed.map((p) => p.text)).toEqual(['甲', '乙尾']);
    // end 覆盖到原始行尾（含图片标记）
    const last = mixed[1];
    expect(last?.start).toBe(5);
    expect(last?.end).toBe(' 甲 \n\n乙[IMG:p]尾'.length);
  });
});

describe('ListeningChapter.kt：formatNovelReadingText（L39）', () => {
  it('indent = false 原样返回；true 时段首补两个全角空格，已有的不重复加', () => {
    expect(LISTEN_KT).toContain('internal fun formatNovelReadingText(text: String, indent: Boolean): String =');
    expect(LISTEN_KT).toContain('if (line.isNotBlank() && !line.startsWith("\\u3000\\u3000"))');

    expect(formatNovelReadingText('甲\n乙', false)).toBe('甲\n乙');
    expect(formatNovelReadingText('甲\n乙', true)).toBe('\u3000\u3000甲\n\u3000\u3000乙');
    // 已经是全角缩进的行不再叠一层
    expect(formatNovelReadingText('\u3000\u3000甲', true)).toBe('\u3000\u3000甲');
    // 空行保持不变（`isNotBlank()` 的短路）
    expect(formatNovelReadingText('甲\n\n乙', true)).toBe('\u3000\u3000甲\n\n\u3000\u3000乙');
  });

  it('paragraphAt 走插入点语义：命中取该段，未命中取前一段，开头之前落第 0 段', () => {
    expect(LISTEN_KT).toContain('val index = binarySearchBy(offset) { it.start }');
    expect(LISTEN_KT).toContain('return if (index >= 0) index else (-index - 2).coerceAtLeast(0)');
    const paras = spokenParagraphs('甲\n乙\n丙');
    expect(paragraphAt(paras, 0)).toBe(0);
    expect(paragraphAt(paras, 1)).toBe(0); // 第 1 段内部 → 插入点 1 → 取前一段
    expect(paragraphAt(paras, 2)).toBe(1); // 精确命中第二段起点
    expect(paragraphAt(paras, 3)).toBe(1); // 第 2 段内部 → 插入点 2 → 取前一段
    expect(paragraphAt(paras, 4)).toBe(2); // 精确命中第三段起点
    expect(paragraphAt(paras, 999)).toBe(2); // 末尾之后 → 最后一段
    expect(paragraphAt(paras, -100)).toBe(0); // 开头之前 → 夹到 0
    expect(paragraphAt([], 5)).toBe(0);
  });
});

describe('ReaderProgressEffect.kt：rememberReaderScrollTopVisible（L16）', () => {
  it('enabled && value > maxValue * 0.2f', () => {
    expect(PROGRESS_KT).toContain(
      'internal fun rememberReaderScrollTopVisible(scrollState: ScrollState, enabled: Boolean): State<Boolean> =',
    );
    expect(PROGRESS_KT).toContain('derivedStateOf { enabled && scrollState.value > scrollState.maxValue * 0.2f }');

    expect(readerScrollTopVisible({ value: 0, maxValue: 1000, enabled: true })).toBe(false);
    expect(readerScrollTopVisible({ value: 200, maxValue: 1000, enabled: true })).toBe(false); // 严格大于
    expect(readerScrollTopVisible({ value: 201, maxValue: 1000, enabled: true })).toBe(true);
    // enabled = false 时不显示（面板收起）
    expect(readerScrollTopVisible({ value: 900, maxValue: 1000, enabled: false })).toBe(false);
    // maxValue = 0 且还在原位（内容不足一屏）→ 不显示
    expect(readerScrollTopVisible({ value: 0, maxValue: 0, enabled: true })).toBe(false);
  });
});

describe('ReaderProgressEffect.kt：ReaderScrollProgressEffect（L23）', () => {
  it('每次滚动都重置 1500ms 定时器（collectLatest），最后一次的位置不丢', () => {
    expect(PROGRESS_KT).toContain('internal fun ReaderScrollProgressEffect(');
    expect(PROGRESS_KT).toContain('snapshotFlow { scrollState.value }.collectLatest { offset ->');
    expect(PROGRESS_KT).toContain('delay(1_500)');
    expect(PROGRESS_KT).toContain('if (!enabled) return@LaunchedEffect');
    expect(READER_PROGRESS_DEBOUNCE_MS).toBe(1500);

    // iOS 侧：scheduleReaderProgressSave 用 clearTimeout + setTimeout 复现 collectLatest。
    // 三连滚动只应落到**最后一次**的位置，且只在停手 1500ms 后落一次。
    vi.useFakeTimers();
    try {
      const saved: number[] = [];
      let pending: { handle: unknown } | undefined;
      const setTimer = (fn: () => void, ms: number): unknown => {
        const id = setTimeout(fn, ms);
        pending = { handle: id };
        return id;
      };
      const clearTimer = (id: unknown): void => {
        clearTimeout(id as ReturnType<typeof setTimeout>);
      };
      let prev: unknown;
      for (const offset of [10, 20, 30]) {
        prev = scheduleReaderProgressSave({
          offset,
          enabled: true,
          onSave: (value) => saved.push(value),
          setTimer,
          clearTimer,
          previous: prev,
        });
      }
      expect(saved).toEqual([]);
      vi.advanceTimersByTime(1499);
      expect(saved).toEqual([]);
      vi.advanceTimersByTime(1);
      expect(saved).toEqual([30]);
      // enabled = false 时根本不排定时器（`return@LaunchedEffect`）
      expect(
        scheduleReaderProgressSave({
          offset: 99,
          enabled: false,
          onSave: (value) => saved.push(value),
          setTimer,
        }),
      ).toBeNull();
      vi.advanceTimersByTime(5000);
      expect(saved).toEqual([30]);
      expect(pending).not.toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('ReaderScreen.kt：BookmarkHangingRibbon（L4481）', () => {
  it('20dp 宽 / 34dp 高 / 6dp 投影；iOS 侧是同尺寸 SVG 飘带', () => {
    expect(SCREEN_KT).toContain('private fun BookmarkHangingRibbon(');
    expect(SCREEN_KT).toContain('.width(DesignTokens.SpaceXl)');
    expect(SCREEN_KT).toContain('.height(34.dp)');
    expect(SCREEN_KT).toContain('shadowElevation = 6f');
    // DesignTokens.SpaceXl = 20.dp
    const tokens = readFileSync(
      androidReference('app/src/main/java/com/example/ui/design/DesignTokens.kt'),
      'utf8',
    );
    expect(tokens).toContain('val SpaceXl = 20.dp');

    expect(READER_SRC).toContain('function BookmarkRibbon(): ReactNode {');
    expect(READER_SRC).toContain('width="20" height="34"');
    expect(READER_SRC).toContain('aria-label={tr(\'书签\')}');
  });
});

describe('ReaderScreen.kt：RenderSinglePage（L4688）', () => {
  it('十三个参数（页号 / 文本 / 标题 / 配色 / 宽度 / 图片高度 / 点击回调 / 样式 / 留白）', () => {
    expect(SCREEN_KT).toContain('private fun RenderSinglePage(');
    for (const param of [
      'pageIndex: Int,',
      'pageText: String,',
      'chapterTitle: String?,',
      'bgColor: Color,',
      'contentWidthPx: Float,',
      'maxImageHeightPx: Float,',
      'onImageClick: (String) -> Unit,',
      'textColor: Color,',
      'bodyStyle: TextStyle,',
      'titleStyle: TextStyle,',
      'titleReservePx: Int,',
      'marginHorizontal: Int,',
    ]) {
      expect(SCREEN_KT).toContain(param);
    }
    // iOS 侧：同样的入参收在一个 props 对象里（SinglePage）
    expect(READER_SRC).toContain('function SinglePage(props: {');
    expect(READER_SRC).toContain('onImageClick');
  });
});

describe('ReaderScreen.kt：ReaderThemePreviewCard（L4884）', () => {
  it('66dp 高 / r14 / 选中 2dp 主色描边 / 未选中 1dp outlineVariant@.4 / 9×7 内边距', () => {
    expect(SCREEN_KT).toContain('private fun ReaderThemePreviewCard(');
    expect(SCREEN_KT).toContain('BorderStroke(2.dp, MintPrimary)');
    expect(SCREEN_KT).toContain('BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.4f))');
    expect(SCREEN_KT).toContain('modifier = modifier.height(66.dp)');
    expect(SCREEN_KT).toContain('padding(horizontal = 9.dp, vertical = 7.dp)');
    expect(SCREEN_KT).toContain('永远相信美好的\\n事情正在发生');
    // 卡面用 preview 自己的 bg/fg
    expect(SCREEN_KT).toContain('color = preview.bg,');
    expect(SCREEN_KT).toContain('color = preview.fg.copy(alpha = 0.6f),');

    expect(cssBlock('.rd-theme-card')).toContain('height: 66px');
    expect(cssBlock('.rd-theme-card')).toContain('border-radius: 14px');
    expect(cssBlock('.rd-theme-card')).toContain('padding: 7px 9px');
    expect(READER_SRC).toContain("className={props.selected ? 'rd-theme-card rd-theme-card--selected' : 'rd-theme-card'}");
  });

  it('五套主题预览的 id / 配色与阅读区同源', () => {
    expect(SCREEN_KT).toContain('preview: ReaderThemePreview,');
    expect(READER_THEME_PREVIEWS.map((p) => p.id)).toEqual([1, 2, 3, 4, 5]);
    expect(READER_THEME_PREVIEWS.map((p) => p.name)).toEqual(['白底', '羊皮', '夜间', '护眼', '纯黑']);
    // 白底与纯黑是最容易写反的两端
    expect(READER_THEME_PREVIEWS[0]?.bg).toBe('#FFFFFF');
    expect(READER_THEME_PREVIEWS[4]?.bg).toBe('#000000');
  });
});

describe('ReaderScreen.kt：ReaderPageModeChip（L4936）', () => {
  it('minHeight 40dp / r12 / 选中 1dp 主色描边 @.8 / 底色主色 @.12', () => {
    expect(SCREEN_KT).toContain('private fun ReaderPageModeChip(');
    expect(SCREEN_KT).toContain('.heightIn(min = 40.dp)');
    expect(SCREEN_KT).toContain('val shape = RoundedCornerShape(DesignTokens.RadiusSm)');
    expect(SCREEN_KT).toContain('border = if (selected) BorderStroke(1.dp, MintPrimary.copy(alpha = 0.8f)) else null,');
    expect(SCREEN_KT).toContain(
      'val tint = if (selected) accentColor.copy(alpha = 0.12f) else contentColor.copy(alpha = 0.04f)',
    );

    expect(cssBlock('.rd-mode-chip')).toContain('min-height: 40px');
    expect(cssBlock('.rd-mode-chip')).toContain('border-radius: 12px');
    expect(READER_SRC).toContain("className={props.selected ? 'rd-mode-chip rd-mode-chip--selected' : 'rd-mode-chip'}");
  });
});

describe('ReaderScreen.kt：ReaderFontOptionRow（L4988）', () => {
  it('minHeight 44dp / r12 / 选中主色 @.10 底 / 勾选圈 18dp', () => {
    expect(SCREEN_KT).toContain('private fun ReaderFontOptionRow(');
    expect(SCREEN_KT).toContain('.heightIn(min = 44.dp)');
    expect(SCREEN_KT).toContain('MintPrimary.copy(alpha = 0.10f)');
    expect(SCREEN_KT).toContain('modifier = Modifier.size(DesignTokens.SpaceLoose)');
    expect(SCREEN_KT).toContain('Spacer(modifier = Modifier.width(DesignTokens.SpaceTight))');
    // DesignTokens.SpaceLoose = 18.dp / SpaceTight = 10.dp
    const tokens = readFileSync(
      androidReference('app/src/main/java/com/example/ui/design/DesignTokens.kt'),
      'utf8',
    );
    expect(tokens).toContain('val SpaceLoose = 18.dp');
    expect(tokens).toContain('val SpaceTight = 10.dp');

    expect(cssBlock('.rd-font-row')).toContain('min-height: 44px');
    expect(cssBlock('.rd-font-row')).toContain('border-radius: 12px');
    expect(cssBlock('.rd-font-icon')).toContain('width: 18px');
  });

  it('四个字体档 + 自定义档的名字映射', () => {
    expect(SCREEN_KT).toContain('family: FontFamily,');
    expect(READING_FONT_FAMILIES.map((f) => f.name)).toEqual(['默认字体', '衬线体', '黑体', '等宽体']);
    expect(CUSTOM_FONT_INDEX).toBe(4);
    expect(readingFontName(1, false)).toBe('衬线体');
    expect(readingFontName(4, true)).toBe('自定义字体');
    expect(readingFontName(4, false)).toBe('自定义字体（未导入）');
    expect(readingFontName(99, false)).toBe('默认字体');
    expect(readingFontFamilyCss(4, 'url(#f)')).toBe('url(#f)');
    expect(readingFontFamilyCss(4, null)).toContain('Noto Sans SC');
  });
});

describe('TouchZoneEditor.kt：ActionChoices（L299）', () => {
  it('泛型列表 + 选中项 + 文案投影；iOS 侧是同一签名的内部组件', () => {
    expect(TOUCH_KT).toContain(
      'private fun <T> ActionChoices(items: List<T>, selected: T, label: (T) -> String, choose: (T) -> Unit) {',
    );
    expect(TOUCH_KT).toContain('FlowRow(horizontalArrangement = Arrangement.spacedBy(DesignTokens.SpaceCompact))');
    expect(TOUCH_KT).toContain('FilterChip(selected = selected == item');

    expect(TOUCH_SRC).toContain('function ActionChoices<T extends string>(props: {');
    expect(TOUCH_SRC).toContain('items: readonly T[];');
    expect(TOUCH_SRC).toContain('labelOf: (item: T) => string;');
    expect(TOUCH_SRC).toContain('onChoose: (item: T) => void;');
    expect(TOUCH_SRC).toContain("className=\"tze__choices\"");
  });
});

describe('TouchZoneEditor.kt：SwipeCalibrationArt（L307）', () => {
  it('纯装饰、不吃指针；中心/轴向/长度三段几何与 Kotlin 一致', () => {
    expect(TOUCH_KT).toContain('private fun SwipeCalibrationArt(zone: TouchZone,');
    expect(TOUCH_KT).toContain('/** Decoration only: never intercepts the calibration pointer stream. */');
    expect(TOUCH_KT).toContain('val axis = if (vertical) Offset(0f, 1f) else Offset(1f, 0f)');
    expect(TOUCH_KT).toContain('val normal = if (vertical) Offset(1f, 0f) else Offset(0f, -1f)');
    expect(TOUCH_KT).toContain('spring(.86f, 580f)');
    expect(TOUCH_KT).toContain('spring(.55f, 280f)');
    expect(TOUCH_KT).toContain('tween(2200, easing = LinearEasing)');

    expect(TOUCH_SRC).toContain('function SwipeCalibrationArt(props: {');
    expect(TOUCH_SRC).toContain("className={props.reduceMotion ? 'tze__art tze__art--still' : 'tze__art'}");
    expect(TOUCH_SRC).toContain('aria-hidden="true"');
    // 轴向：纵向 (0,1) / 横向 (1,0)；法向：纵向 (1,0) / 横向 (0,-1)
    expect(TOUCH_SRC).toContain('const axisX = vertical ? 0 : 1;');
    expect(TOUCH_SRC).toContain('const axisY = vertical ? 1 : 0;');
    expect(TOUCH_SRC).toContain('const normalX = vertical ? 1 : 0;');
    expect(TOUCH_SRC).toContain('const normalY = vertical ? 0 : -1;');
  });

  it('校准达标样本数 12（`sample >= 12f`）', () => {
    expect(TOUCH_KT).toContain('sample >= 12f');
    expect(TOUCH_SRC).toContain('const CALIBRATION_MIN_SAMPLE = 12;');
  });
});
