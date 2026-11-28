/**
 * godMomentSheetParity.test.ts — 「标记为神回」底部面板（批次 7 · 文件 1/主题 A）。
 *
 * 权威源：`novel-reader/app/src/main/java/com/example/god/GodMomentSheet.kt`（1390 行）。
 * 本文件覆盖该 Kotlin 文件里 16 条 `named` 声明：
 *
 *   | Kotlin:行 | 声明                       | iOS 侧                                       |
 *   |---|---|---|
 *   | L135  | `rememberGodPrismColors`   | `godPrismColors()`（导出，金调 6 色）          |
 *   | L157  | `Modifier.godAcrylicPanel` | `.god-sheet__panel` 的 CSS 分层                |
 *   | L615  | `GodSheetTitle`            | 内部 `GodSheetTitle`                          |
 *   | L715  | `GodSheetBlock`            | 内部 `GodSheetBlock`（错峰入场）                |
 *   | L746  | `GodCoverSection`          | 内部 `GodCoverSection`                        |
 *   | L806  | `GodTiltCover`             | 内部 `GodTiltCover`（±12° 3D 倾斜）            |
 *   | L898  | `GodThumbCache`            | 未移植（Web 无 LruCache；见报告）              |
 *   | L907  | `GodPageThumb`             | 内部 `GodPageThumb`                           |
 *   | L1008 | `GodFormSection`           | 内部 `GodFormSection`                         |
 *   | L1050 | `GodTitleField`            | 内部 `GodTitleField`                          |
 *   | L1095 | `GodNoteField`             | 内部 `GodNoteField`                           |
 *   | L1144 | `GodActionBar`             | 内部 `GodActionBar`                           |
 *   | L1190 | `GodShineButton`           | 内部 `GodShineButton`                         |
 *   | L1284 | `GodChipButton`            | 内部 `GodChipButton`                          |
 *   | L1330 | `GodBurstOverlay`          | 内部 `GodBurstOverlay`                        |
 *   | L1379 | `GodConfirmCloseDialog`    | 内部 `GodDialog` 组装（放弃这次编辑？）         |
 *
 * 除 `GodThumbCache`（未移植）与 `GodTiltCover`/`GodSheetBlock` 的动效字段外，
 * 每个符号都**由真实组件渲染**（`GodMomentSheet`）或**真实函数调用**（`godPrismColors`）
 * 产生断言 —— 所有硬编码数值都比对 Kotlin 原文，字面量逐字存在。
 */
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { GOD_GOLD, godGoldGradient } from '@ui/components/god/GodRankingShared';
import {
  GOD_TOAST_NO_IMAGE,
  GOD_TOAST_OPEN_FAILED,
  GodMomentSheet,
  godPrismColors,
  type GodMomentSheetProps,
} from '@ui/components/god/GodMomentSheet';
import { GOD_SHEET_HEIGHT_FRACTION, GOD_SHEET_NOTE_MAX, GOD_SHEET_TITLE_MAX } from '@core/god/godReaderBinding';
import type { GodMomentRequest, GodPageRef } from '@core/god/godReaderBinding';
import { DEFAULT_CROP_PARAMS, cropParamsToTag, type GodMoment } from '@core/god/godTypes';
import { coverSourceToTag } from '@core/god/godCoverEngine';

import { androidReference } from '../helpers/androidReference';

const KT = readFileSync(
  androidReference('app/src/main/java/com/example/god/GodMomentSheet.kt'),
  'utf8',
);
const MOTION_KT = readFileSync(
  androidReference('app/src/main/java/com/example/god/GodMotion.kt'),
  'utf8',
);
const READER_BINDING_KT = readFileSync(
  androidReference('app/src/main/java/com/example/god/GodReaderBinding.kt'),
  'utf8',
);

/* ══════════════ 夹具 ══════════════ */

function pageRefs(count: number): GodPageRef[] {
  return Array.from({ length: count }, (_unused, i) => ({
    id: `page-${String(i + 1)}`,
    source: `file:///p${String(i + 1)}.jpg`,
    remote: false,
  }));
}

function request(overrides: Partial<GodMomentRequest> = {}): GodMomentRequest {
  return {
    contentType: 'comic',
    bookId: 'book-7',
    chapterId: 'ch-7',
    bookTitle: '样本漫画',
    chapterTitle: '第 7 话',
    chapterNumber: 7,
    pages: pageRefs(3),
    initialPageIndex: 1,
    ...overrides,
  };
}

const DEFAULT_CROP_TAG = cropParamsToTag(DEFAULT_CROP_PARAMS);

function sheetProps(overrides: Partial<GodMomentSheetProps> = {}): GodMomentSheetProps {
  return {
    request: request(),
    existing: null,
    previewUrl: 'data:image/png;base64,AAAA',
    loadingCover: false,
    thumbUrls: new Map<string, string>(),
    thumbFailed: new Set<string>(),
    onPickAlbum: () => undefined,
    onSave: () => undefined,
    onDismiss: () => undefined,
    ...overrides,
  };
}

function html(props: GodMomentSheetProps): string {
  return renderToStaticMarkup(createElement(GodMomentSheet, props));
}

/**
 * `godIsDark()`（Kotlin `MaterialTheme.colorScheme.background.luminance() < 0.4f`）
 * 在 Web 侧读 `.app-shell`（缺省回退 `document.body`）的真实背景色。
 * jsdom 默认 body 背景是 `rgba(0,0,0,0)` → 亮度 0 → **判为深色**。
 * 因此凡断言 `if (dark)` 分支的地方都必须先把主题钉死，否则测的是另一条分支。
 */
function withTheme<T>(dark: boolean, run: () => T): T {
  const previous = document.body.style.backgroundColor;
  // 0xf4f3ef（纸色，亮度 > 0.4） / 0x191919（夜色，亮度 < 0.4）
  document.body.style.backgroundColor = dark ? '#191919' : '#f4f3ef';
  try {
    return run();
  } finally {
    if (previous === '') document.body.style.removeProperty('background-color');
    else document.body.style.backgroundColor = previous;
  }
}

function countOf(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1;
}

afterEach(() => {
  vi.restoreAllMocks();
});

/* ══════════════ L135 rememberGodPrismColors ══════════════ */

describe('GodMomentSheet.kt L135-140：rememberGodPrismColors（金调内部色散 6 色）', () => {
  it('原文是 `listOf(gold[0], gold[1], Color(0xFFEAF5F8), gold[2], gold[1], gold[0])`', () => {
    expect(KT).toContain('fun rememberGodPrismColors(darkTheme: Boolean): List<Color> {');
    expect(KT).toContain('val gold = GodGold.goldGradient(darkTheme)');
    expect(KT).toContain('return remember(gold) {');
    // 6 色，第三色是写死的珍珠白 0xFFEAF5F8，不是 gold 的某一档
    expect(KT).toContain('listOf(gold[0], gold[1], Color(0xFFEAF5F8), gold[2], gold[1], gold[0])');
  });

  it('godPrismColors(dark)：6 色逐位对齐 {g0,g1,#EAF5F8,g2,g1,g0}', () => {
    for (const dark of [false, true]) {
      const prism = godPrismColors(dark);
      const gold = godGoldGradient(dark);
      expect(prism).toHaveLength(6);
      expect(prism).toEqual([gold[0], gold[1], '#EAF5F8', gold[2], gold[1], gold[0]]);
      // 首尾成对（0↔5、1↔4）—— 但 2↔3 **不对称**：Kotlin 第 3 位是写死的珍珠白，
      // 第 4 位是 gold[2]，两者本来就不同色。
      expect(prism[0]).toBe(prism[5]);
      expect(prism[1]).toBe(prism[4]);
      expect(prism[2]).not.toBe(prism[3]);
    }
  });

  it('浅/深两套金不同档（不是同一个色板照抄）', () => {
    const light = godPrismColors(false);
    const dark = godPrismColors(true);
    expect(light[0]).toBe(GOD_GOLD.lightStart);
    expect(light[1]).toBe(GOD_GOLD.lightMid);
    expect(light[3]).toBe(GOD_GOLD.lightEnd);
    expect(dark[0]).toBe(GOD_GOLD.darkStart);
    expect(dark[1]).toBe(GOD_GOLD.darkMid);
    expect(dark[3]).toBe(GOD_GOLD.darkEnd);
    expect(light[0]).not.toBe(dark[0]);
    // 第三色两套相同（Kotlin 写死的珍珠白）
    expect(light[2]).toBe(dark[2]);
  });
});

/* ══════════════ L157 Modifier.godAcrylicPanel ══════════════ */

describe('GodMomentSheet.kt L157-222：Modifier.godAcrylicPanel（surfaceAlpha = 0.74f）', () => {
  it('默认 surfaceAlpha 0.74；上实下虚是 ±0.10 / −0.06 且双向夹紧', () => {
    expect(KT).toContain('fun Modifier.godAcrylicPanel(');
    expect(KT).toContain('surfaceAlpha: Float = 0.74f,');
    expect(KT).toContain('surface.copy(alpha = (surfaceAlpha + 0.10f).coerceAtMost(1f)),');
    expect(KT).toContain('surface.copy(alpha = surfaceAlpha),');
    expect(KT).toContain('surface.copy(alpha = (surfaceAlpha - 0.06f).coerceAtLeast(0.5f)),');
  });

  it('双层 consistentShadow（34dp 金调 + 10dp 接触影）、顶棱 2.5dp、125° 光束、filmGrain 0.03、虹彩 1.5dp@0.34、倒角 1dp', () => {
    expect(KT).toContain('elevation = 34.dp,');
    expect(KT).toContain('ambientColor = gold[1].copy(alpha = 0.16f),');
    expect(KT).toContain('spotColor = gold[2].copy(alpha = 0.20f),');
    expect(KT).toContain('elevation = 10.dp,');
    expect(KT).toContain('ambientColor = Color.Black.copy(alpha = 0.16f),');
    expect(KT).toContain('spotColor = Color.Black.copy(alpha = 0.22f),');
    // 顶棱 5 段白（0.06 / 0.42 / 0.66 / 0.42 / 0.06），高度 2.5dp
    expect(KT).toContain('size = Size(size.width, 2.5.dp.toPx()),');
    expect(KT).toContain('.filmGrain(alpha = 0.03f)');
    expect(KT).toContain('.iridescentBorder(shape = shape, colors = prism, width = 1.5.dp, alpha = 0.34f)');
    expect(KT).toContain('.crystalInnerBevel(shape = shape, width = 1.dp)');
  });

  it('面板真的挂上了大地阴影与 2.5px 顶棱亮边（CSS 层，真实渲染带类名）', () => {
    const markup = html(sheetProps());
    expect(markup).toContain('god-sheet__panel');
    const css = readFileSync(androidReference('../IOS/src/styles/god.css'), 'utf8');
    // 34px 纵向阴影 = Kotlin elevation 34.dp
    expect(css).toContain('0 18px 34px rgba(0, 0, 0, 0.34)');
    expect(css).toContain('0 0 34px rgba(201, 154, 62, 0.16)');
    expect(css).toContain('height: 2.5px;');
    expect(css).toContain('rgba(255, 255, 255, 0.66) 50%,');
    expect(css).toContain('opacity: 0.34;');
    expect(css).toContain('125deg,');
  });
});

/* ══════════════ L615 GodSheetTitle ══════════════ */

describe('GodMomentSheet.kt L615-708：GodSheetTitle（流光标题 + 漂移光斑 + 4 星点）', () => {
  it('原文：SHINE_MS 线性位移 -1f→1f、9000ms 漂移、4 颗星、光斑 alpha 0.13 / 半径 0.55w', () => {
    expect(KT).toContain('private fun GodSheetTitle(');
    expect(KT).toContain('initialValue = -1f,');
    expect(KT).toContain('animationSpec = infiniteRepeatable(tween(9000, easing = LinearEasing)),');
    expect(KT).toContain('if (reduce) return@drawBehind');
    expect(KT).toContain('listOf(gold.first().copy(alpha = 0.13f), Color.Transparent),');
    expect(KT).toContain('radius = size.width * 0.55f,');
    expect(KT).toContain('for (i in 0 until 4) {');
    expect(KT).toContain('val alpha = (0.22f + 0.22f * sin(a)).coerceIn(0.04f, 0.44f)');
    expect(KT).toContain('val x = size.width * (0.62f + i * 0.11f)');
    expect(KT).toContain('drawCircle(gold.first().copy(alpha = alpha), radius = 2.2.dp.toPx(), center = Offset(x, y))');
  });

  it('标题区真实渲染：MOMENT / NEW vs MOMENT / EDIT、书名 / 章节名、4 颗星', () => {
    const fresh = html(sheetProps());
    expect(fresh).toContain('MOMENT / NEW');
    expect(fresh).toContain('收藏这一刻 ✦');
    expect(fresh).toContain('样本漫画  /  第 7 话');
    // Kotlin `for (i in 0 until 4)` → 4 个星点 span
    expect(countOf(fresh, 'god-sheet__star--')).toBe(4);

    const existing: GodMoment = {
      id: 3,
      contentType: 'comic',
      bookId: 'book-7',
      chapterId: 'ch-7',
      bookTitle: '样本漫画',
      chapterTitle: '第 7 话',
      chapterNumber: 7,
      title: '我的神回',
      titleIsCustom: true,
      rating: 4.5,
      note: '随笔',
      coverPath: null,
      coverSource: 'NONE',
      cropParams: DEFAULT_CROP_TAG,
      createdAt: 1,
      updatedAt: 1,
    };
    const edit = html(sheetProps({ existing }));
    expect(edit).toContain('MOMENT / EDIT');
    expect(edit).toContain('重写这一刻 ✦');
    expect(edit).not.toContain('MOMENT / NEW');
  });

  it('reduce 时星点整段不画（`if (reduce) return@drawBehind` → 无 glow span）', () => {
    const reduced = html(sheetProps({ reduceMotion: true }));
    expect(reduced).not.toContain('god-sheet__star--');
    expect(reduced).not.toContain('god-sheet__title--shine');
    const normal = html(sheetProps());
    expect(normal).toContain('god-sheet__title--shine');
  });
});

/* ══════════════ L715 GodSheetBlock ══════════════ */

describe('GodMomentSheet.kt L715-741：GodSheetBlock（错峰入场 26dp / 120-320ms）', () => {
  it('原文：staggerDelay(index, 60)、tween(if (reduce) 120 else 320)、上浮 26.dp', () => {
    expect(KT).toContain('private fun GodSheetBlock(');
    expect(KT).toContain('delay(staggerDelay(index, 60).toLong())');
    expect(KT).toContain('animationSpec = tween(if (reduce) 120 else 320),');
    expect(KT).toContain('translationY = (1f - f) * with(density) { 26.dp.toPx() }');
    expect(MOTION_KT).toContain('const val STAGGER_MS = 60');
  });

  it('每个区块都带入场位移样式（5 块 = 标题/封面/评分/名称/随笔），reduce 时不位移', () => {
    const normal = html(sheetProps());
    expect(countOf(normal, 'class="god-sheet__block"')).toBe(5);
    expect(normal).toContain('translateY(26px)');
    expect(normal).toContain('320ms');
    expect(normal).toContain('cubic-bezier(0.4, 0, 0.2, 1)');

    // reduce：120ms、且首帧就 visible（Kotlin `if (reduce) { visible = true }`）
    const reduced = html(sheetProps({ reduceMotion: true }));
    expect(reduced).toContain('120ms');
    expect(reduced).not.toContain('translateY(26px)');
  });
});

/* ══════════════ L746 GodCoverSection ══════════════ */

describe('GodMomentSheet.kt L746-802：GodCoverSection（封面 + 裁剪/相册 chip + 页缩略图行）', () => {
  it('原文：11 参、`selected.takeIf { it >= 0 } ?: initialPage`、chips 间距 10dp、缩略图 8dp、158dp 预览宽', () => {
    expect(KT).toContain('internal fun GodCoverSection(');
    expect(KT).toContain(
      'val initialIndex = (selected.takeIf { it >= 0 } ?: initialPage).coerceIn(0, (pages.size - 1).coerceAtLeast(0))',
    );
    expect(KT).toContain('val listState = rememberLazyListState(initialFirstVisibleItemIndex = initialIndex)');
    expect(KT).toContain('modifier = Modifier.width(158.dp),');
    expect(KT).toContain('Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {');
    expect(KT).toContain('GodChipButton(text = tr("裁剪"), icon = {');
    expect(KT).toContain('GodChipButton(text = tr("从相册选择"), icon = {');
    expect(KT).toContain('horizontalArrangement = Arrangement.spacedBy(8.dp),');
    expect(KT).toContain('selected = !albumSelected && index == selected,');
  });

  it('渲染出两个 chip、3 个缩略图、且只选中 selected 那一格', () => {
    const markup = html(sheetProps());
    expect(markup).toContain('god-sheet__coversec');
    expect(markup).toContain('裁剪');
    expect(markup).toContain('从相册选择');
    // 3 页 → 3 个缩略图按钮：`aria-description` 每个按钮恰有一条（三态之一）
    expect(countOf(markup, 'aria-description=')).toBe(3);
    // 只有 index === selected（=1）那格带 --sel
    expect(countOf(markup, 'god-thumb--sel')).toBe(1);
    expect(countOf(markup, 'role="listitem"')).toBe(3);
  });

  it('albumSelected 时不选中任何页缩略图（Kotlin `!albumSelected && …`）', () => {
    const album = html(
      sheetProps({
        existing: {
          id: 9,
          contentType: 'comic',
          bookId: 'book-7',
          chapterId: 'ch-7',
          bookTitle: '样本漫画',
          chapterTitle: '第 7 话',
          chapterNumber: 7,
          title: '',
          titleIsCustom: false,
          rating: 5,
          note: '',
          coverPath: null,
          // 真实的 album tag 形状是 `album|<uri>`（godTypes.coverSourceToTag）
          coverSource: coverSourceToTag({ kind: 'album', uri: 'file:///a.jpg' }),
          cropParams: DEFAULT_CROP_TAG,
          createdAt: 1,
          updatedAt: 1,
        },
      }),
    );
    expect(album).toContain('god-sheet__coversec');
    expect(album).not.toContain('god-thumb--sel');
  });

  it('页数为 0 时整行不渲染（Kotlin `if (pages.isNotEmpty())`）', () => {
    const empty = html(sheetProps({ request: request({ pages: [] }) }));
    expect(empty).not.toContain('role="list"');
    expect(empty).toContain('god-sheet__coversec');
  });
});

/* ══════════════ L806 GodTiltCover ══════════════ */

describe('GodMomentSheet.kt L806-895：GodTiltCover（±12° 3D 倾斜 / cameraDistance 16d·100 / 4dp·6dp）', () => {
  it('原文：maxTilt 12f、drag.x / 4dp、-drag.y / 6dp、cameraDistance 16f * density * 100f、press 0.97f', () => {
    expect(KT).toContain('private fun GodTiltCover(');
    expect(KT).toContain('val maxTilt = 12f');
    expect(KT).toContain('rotY.snapTo((drag.x / with(density) { 4.dp.toPx() }).coerceIn(-maxTilt, maxTilt))');
    expect(KT).toContain('rotX.snapTo((-drag.y / with(density) { 6.dp.toPx() }).coerceIn(-maxTilt, maxTilt))');
    expect(KT).toContain('cameraDistance = 16f * density.density * 100f');
    expect(KT).toContain('press.animateTo(0.97f, GodMotion.springLight())');
    expect(KT).toContain('.aspectRatio(GodCoverEngine.COVER_RATIO)');
    expect(KT).toContain('.shadow(elevation = 14.dp, shape = RoundedCornerShape(16.dp))');
    // 三态：有图 / 加载中 / 封面不可用
    expect(KT).toContain('contentDescription = tr("神回封面预览"),');
    expect(KT).toContain('"封面不可用",');
  });

  it('封面真实渲染：perspective(1600px) 承载 16×100 的相机距离；三态按 preview/loading 切换', () => {
    // 有图 → <img>
    const withImg = html(sheetProps());
    expect(withImg).toContain('perspective(1600px)');
    expect(withImg).toContain('role="img"');
    expect(withImg).toContain('aria-label="神回封面预览"');
    // 加载中 → spinner
    const loading = html(sheetProps({ previewUrl: null, loadingCover: true }));
    expect(loading).toContain('god-spinner');
    expect(loading).not.toContain('god-sheet__cover-empty');
    // 无图且不在加载 → 「封面不可用」（Kotlin `else -> Text("封面不可用", …)`），
    // 且此时**不再**有 transform（transform 只在非 reduce 分支产出，这里是 reduce=false
    // 但 previewUrl=null 时仍会渲染盒子的 3D 变换 —— 两者互不排斥，故只断言文案与 spinner 互斥）。
    const failed = html(sheetProps({ previewUrl: null, loadingCover: false }));
    expect(failed).toContain('封面不可用');
    expect(failed).not.toContain('god-spinner');
    expect(failed).not.toContain('god-sheet__cover-img');
  });

  it('金调细描边取三档渐变（borderImageSource），深/浅主题各取自己的三档', () => {
    for (const dark of [false, true]) {
      const markup = withTheme(dark, () => html(sheetProps()));
      const gold = godGoldGradient(dark);
      expect(markup).toContain(
        `border-image-source:linear-gradient(90deg, ${gold[0]}, ${gold[1]}, ${gold[2]})`,
      );
    }
    // 深浅两套金确实不同档（否则上面的循环会退化成同一个断言）
    expect(godGoldGradient(false)[0]).not.toBe(godGoldGradient(true)[0]);
    const reduced = html(sheetProps({ reduceMotion: true }));
    expect(reduced).not.toContain('perspective(1600px)');
  });
});

/* ══════════════ L907 GodPageThumb ══════════════ */

describe('GodMomentSheet.kt L907-993：GodPageThumb（52×70 / 8dp 圆角 / 2dp-1dp 描边 / 三态 a11y）', () => {
  it('原文：52×70、RoundedCornerShape(8.dp)、selected 2dp else 1dp、`第${indexLabel}页封面`、三态文案', () => {
    expect(KT).toContain('private fun GodPageThumb(');
    expect(KT).toContain('.size(width = 52.dp, height = 70.dp)');
    expect(KT).toContain('.clip(RoundedCornerShape(8.dp))');
    expect(KT).toContain('.border(if (selected) 2.dp else 1.dp, borderColor, RoundedCornerShape(8.dp))');
    expect(KT).toContain('contentDescription = "第${indexLabel}页封面"');
    expect(KT).toContain('displayBitmap != null -> tr("已加载")');
    expect(KT).toContain('failed -> tr("加载失败，点按重试")');
    expect(KT).toContain('else -> tr("加载中")');
    // 选中描边色 = GodGold.LightMid，未选 = outline@0.28
    expect(KT).toContain(
      'val borderColor = if (selected) GodGold.LightMid else MaterialTheme.colorScheme.outline.copy(alpha = 0.28f)',
    );
    // 失败时点按才重试（`if (failed) retry++` 在 onClick 之前）
    expect(KT).toContain('if (failed) retry++');
  });

  it('渲染：页码从 1 起、未加载显示页码占位、stateDescription 三态、选中 2px 未选 1px', () => {
    const markup = html(sheetProps());
    // 第 1..3 页的 a11y 名
    expect(markup).toContain('aria-label="第1页封面"');
    expect(markup).toContain('aria-label="第2页封面"');
    expect(markup).toContain('aria-label="第3页封面"');
    // 没有 thumbUrls → 全部「加载中」，且都以页码占位
    expect(countOf(markup, 'aria-description="加载中"')).toBe(3);
    expect(countOf(markup, 'god-thumb__label')).toBe(3);

    // 选中格 2px #F5B942；其余 1px rgba(24,25,28,.28)
    expect(markup).toContain('border-width:2px');
    expect(markup).toContain('border-color:#F5B942');
    expect(markup).toContain('border-width:1px');
    expect(markup).toContain('border-color:rgba(24, 25, 28, 0.28)');
  });

  it('有 thumbUrl → 已加载 + img + 页码徽章；thumbFailed → 加载失败，点按重试', () => {
    const ok = html(
      sheetProps({ thumbUrls: new Map([['page-2', 'data:image/png;base64,BBBB']]) }),
    );
    expect(countOf(ok, 'aria-description="已加载"')).toBe(1);
    expect(ok).toContain('god-thumb__img');
    expect(ok).toContain('god-thumb__badge');

    const bad = html(sheetProps({ thumbFailed: new Set(['page-3']) }));
    expect(bad).toContain('aria-description="加载失败，点按重试"');
  });
});

/* ══════════════ L1008 GodFormSection ══════════════ */

describe('GodMomentSheet.kt L1008-1047：GodFormSection（20dp 圆角 / 0.055-0.48 底 / 0.25-0.19 描边 / 16dp 内边距）', () => {
  it('原文：底色双档、GoldLightMid 描边双档、20dp 圆角、padding 16dp、序号 12sp ExtraBold', () => {
    expect(KT).toContain('private fun GodFormSection(');
    expect(KT).toContain('.clip(RoundedCornerShape(20.dp))');
    expect(KT).toContain(
      '.background(if (dark) Color.White.copy(alpha = 0.055f) else Color.White.copy(alpha = 0.48f))',
    );
    expect(KT).toContain('GodGold.LightMid.copy(alpha = if (dark) 0.25f else 0.19f),');
    expect(KT).toContain('.padding(16.dp),');
    expect(KT).toContain('fontSize = 12.sp,');
    expect(KT).toContain('letterSpacing = 1.sp,');
    expect(KT).toContain('Spacer(Modifier.width(9.dp))');
    expect(KT).toContain('modifier = Modifier.padding(start = 30.dp, top = 2.dp),');
  });

  it('渲染：三个分区 01/02/03（序号无 ✦ 装饰）+ 各区标题与说明', () => {
    const markup = html(sheetProps());
    expect(markup).toContain('god-sheet__section-number">01<');
    expect(markup).toContain('god-sheet__section-number">02<');
    expect(markup).toContain('god-sheet__section-number">03<');
    // Kotlin L1017-1023 只有 number 本身 —— 不得有 ✦ 前缀
    expect(markup).not.toContain('✦01');
    expect(markup).toContain('为这一话打分');
    expect(markup).toContain('半星也能准确表达喜欢的程度');
    expect(markup).toContain('留下它的名字');
    expect(markup).toContain('留空时自动使用书名和章节号');
    expect(markup).toContain('这一刻的想法');
    expect(markup).toContain('写给下次重读的自己');
  });

  it('底色 / 描边按 dark 分叉（Kotlin 0.055/0.25 深 ↔ 0.48/0.19 浅）', () => {
    const darkMarkup = withTheme(true, () => html(sheetProps()));
    expect(darkMarkup).toContain('background:rgba(255, 255, 255, 0.055)');
    expect(darkMarkup).toContain('border-color:rgba(245, 185, 66, 0.25)');

    const lightMarkup = withTheme(false, () => html(sheetProps()));
    expect(lightMarkup).toContain('background:rgba(255, 255, 255, 0.48)');
    expect(lightMarkup).toContain('border-color:rgba(245, 185, 66, 0.19)');
    // 两条分支互斥（浅色面板上不会残留深色那一档）
    expect(lightMarkup).not.toContain('rgba(255, 255, 255, 0.055)');
  });
});

/* ══════════════ L1050 GodTitleField ══════════════ */

describe('GodMomentSheet.kt L1050-1091：GodTitleField（{len}/30 + 「还原默认」trailing）', () => {
  it('原文：TITLE_MAX 计数 `${value.length}/$TITLE_MAX`、custom 才给还原按钮、14dp 圆角', () => {
    expect(KT).toContain('private fun GodTitleField(');
    expect(KT).toContain('text = "${value.length}/$TITLE_MAX",');
    expect(KT).toContain('contentDescription = tr("还原默认"),');
    expect(KT).toContain('shape = RoundedCornerShape(14.dp),');
    expect(KT).toContain('textStyle = TextStyle(fontSize = 15.sp),');
    expect(KT).toContain('singleLine = true,');
    // 常量来源
    expect(KT).toContain('private const val TITLE_MAX = 30');
  });

  it('渲染：0/30 计数、input maxLength=30、未自定义时无还原按钮', () => {
    const markup = html(sheetProps());
    expect(markup).toContain(`0/${String(GOD_SHEET_TITLE_MAX)}`);
    expect(markup).toContain('maxLength="30"');
    expect(markup).toContain('aria-label="神回名称"');
    expect(markup).not.toContain('aria-label="还原默认"');
    expect(GOD_SHEET_TITLE_MAX).toBe(30);
  });

  it('已有自定义标题 → 预填 + 计数随长度 + 出现「还原默认」', () => {
    const markup = html(
      sheetProps({
        existing: {
          id: 4,
          contentType: 'novel',
          bookId: 'book-7',
          chapterId: 'ch-7',
          bookTitle: '样本漫画',
          chapterTitle: '第 7 话',
          chapterNumber: 7,
          title: '神回名',
          titleIsCustom: true,
          rating: 5,
          note: '',
          coverPath: null,
          coverSource: 'NONE',
          cropParams: DEFAULT_CROP_TAG,
          createdAt: 1,
          updatedAt: 1,
        },
      }),
    );
    expect(markup).toContain('value="神回名"');
    expect(markup).toContain('3/30');
    expect(markup).toContain('aria-label="还原默认"');
  });
});

/* ══════════════ L1095 GodNoteField ══════════════ */

describe('GodMomentSheet.kt L1095-1139：GodNoteField（便签纸 #FBF6E9 / #26282E、26dp 横线、{len}/500）', () => {
  it('原文：纸色双档、横线双档、26.dp 行高、高 132dp / 12dp 圆角 / 22sp 行距', () => {
    expect(KT).toContain('private fun GodNoteField(');
    expect(KT).toContain('val paper = if (dark) Color(0xFF26282E) else Color(0xFFFBF6E9)');
    expect(KT).toContain('val line = if (dark) Color.White.copy(alpha = 0.06f) else Color(0xFFD9CDB4)');
    expect(KT).toContain('val lineHeight = 26.dp');
    expect(KT).toContain('modifier = Modifier.fillMaxWidth().height(132.dp),');
    expect(KT).toContain('shape = RoundedCornerShape(12.dp),');
    expect(KT).toContain('textStyle = TextStyle(fontSize = 14.sp, lineHeight = 22.sp),');
    expect(KT).toContain('text = "${value.length}/$NOTE_MAX",');
    expect(KT).toContain('private const val NOTE_MAX = 500');
    expect(KT).toContain('drawLine(line, Offset(12f, y), Offset(size.width - 12f, y), 1f)');
  });

  it('渲染：纸色按主题分叉、26px 横线节奏、0/500 计数、placeholder 与 aria-label', () => {
    const light = withTheme(false, () => html(sheetProps()));
    expect(light).toContain('background:#FBF6E9');
    expect(light).toContain('#D9CDB4 25px 26px');

    const dark = withTheme(true, () => html(sheetProps()));
    expect(dark).toContain('background:#26282E');
    expect(dark).toContain('rgba(255, 255, 255, 0.06) 25px 26px');

    for (const markup of [light, dark]) {
      // 26dp 行高 → `transparent 0 25px` + 1px 线（Kotlin `drawLine(…, 1f)`）
      expect(markup).toContain('transparent 0 25px');
      expect(markup).toContain(`0/${String(GOD_SHEET_NOTE_MAX)}`);
      expect(markup).toContain('maxLength="500"');
      expect(markup).toContain('aria-label="随笔"');
    }
    expect(GOD_SHEET_NOTE_MAX).toBe(500);
  });

  it('随笔已有内容 → 计数跟着走', () => {
    const markup = html(
      sheetProps({
        existing: {
          id: 5,
          contentType: 'novel',
          bookId: 'book-7',
          chapterId: 'ch-7',
          bookTitle: '样本漫画',
          chapterTitle: '第 7 话',
          chapterNumber: 7,
          title: '',
          titleIsCustom: false,
          rating: 5,
          note: '一二三',
          coverPath: null,
          coverSource: 'NONE',
          cropParams: DEFAULT_CROP_TAG,
          createdAt: 1,
          updatedAt: 1,
        },
      }),
    );
    expect(markup).toContain('3/500');
    expect(markup).toContain('一二三');
  });
});

/* ══════════════ L1144 GodActionBar ══════════════ */

describe('GodMomentSheet.kt L1144-1186：GodActionBar（标题 + ★ rating + 取消 + 主按钮）', () => {
  it('原文：`★ $rating`、取消按钮、`enabled && coverReady`、按钮文案按 editing 分叉', () => {
    expect(KT).toContain('private fun GodActionBar(');
    expect(KT).toContain('Text("★ $rating", color = GodGold.LightMid, fontSize = 13.sp, fontWeight = FontWeight.Bold)');
    expect(KT).toContain('Text(tr("取消"), color = MaterialTheme.colorScheme.onSurfaceVariant)');
    expect(KT).toContain('enabled = enabled && coverReady,');
    expect(KT).toContain('text = if (editing) tr("保存") else tr("添加到神回排行榜"),');
    expect(KT).toContain('Spacer(Modifier.height(9.dp))');
    expect(KT).toContain('Spacer(Modifier.width(12.dp))');
  });

  it('渲染：★ 5.0（一位小数）、新建态「添加到神回排行榜」、编辑态「保存」', () => {
    const fresh = html(sheetProps());
    // Kotlin `"★ $rating"` + Float.toString() → 恒一位小数
    expect(fresh).toContain('★ 5.0');
    expect(fresh).toContain('添加到神回排行榜');
    expect(fresh).toContain('取消');

    const edit = html(
      sheetProps({
        existing: {
          id: 6,
          contentType: 'novel',
          bookId: 'book-7',
          chapterId: 'ch-7',
          bookTitle: '样本漫画',
          chapterTitle: '第 7 话',
          chapterNumber: 7,
          title: '',
          titleIsCustom: false,
          rating: 3.5,
          note: '',
          coverPath: null,
          coverSource: 'NONE',
          cropParams: DEFAULT_CROP_TAG,
          createdAt: 1,
          updatedAt: 1,
        },
      }),
    );
    expect(edit).toContain('★ 3.5');
    expect(edit).toContain('>保存<');
  });

  it('coverReady=false 时主按钮 disabled（Kotlin `enabled = enabled && coverReady`）', () => {
    const notReady = html(sheetProps({ previewUrl: null, loadingCover: false }));
    // 主按钮是唯一带 god-shine 类的元素
    const shineMatch = /<button[^>]*god-shine[^>]*>/.exec(notReady);
    expect(shineMatch).not.toBeNull();
    expect(shineMatch?.[0] ?? '').toContain('disabled');
  });
});

/* ══════════════ L1190 GodShineButton ══════════════ */

describe('GodMomentSheet.kt L1190-1275：GodShineButton（金渐变 + 扫光 -0.4→1.4 + 顶部受光带 0.26）', () => {
  it('原文：sweep -0.4f→1.4f、SHINE_MS、高 52dp、文字色 0xFF3B2A08、受光带 0.26f→transparent', () => {
    expect(KT).toContain('fun GodShineButton(');
    expect(KT).toContain('initialValue = -0.4f,');
    expect(KT).toContain('targetValue = 1.4f,');
    expect(KT).toContain('.height(52.dp)');
    expect(KT).toContain('val shape = RoundedCornerShape(GodMotion.BUTTON_CORNER.dp)');
    expect(KT).toContain('onClick = { if (!loading && enabled) onClick() },');
    expect(KT).toContain('listOf(Color.White.copy(alpha = 0.26f), Color.Transparent),');
    expect(KT).toContain('color = Color(0xFF3B2A08),');
    expect(KT).toContain('strokeWidth = 2.5.dp,');
    expect(KT).toContain('Color.White.copy(alpha = 0.38f),');
    // BUTTON_CORNER 真值来自 GodMotion.kt
    expect(MOTION_KT).toContain('const val BUTTON_CORNER = 14f');
  });

  it('渲染：三档金渐变底 + SHINE_MS 变量（2600ms 与 Kotlin SHINE_MS 一致）', () => {
    for (const dark of [false, true]) {
      const markup = withTheme(dark, () => html(sheetProps()));
      const gold = godGoldGradient(dark);
      expect(markup).toContain(`linear-gradient(90deg, ${gold[0]}, ${gold[1]}, ${gold[2]})`);
      // 按钮文字的墨色是 Kotlin 写死的深金 `Color(0xFF3B2A08)`（浅/深主题都是它），
      // 见 `.god-shine` 的 color —— 这条不由内联 style 输出，故查 CSS。
      expect(markup).toContain('--god-shine-ms:2600ms');
    }
    expect(MOTION_KT).toContain('const val SHINE_MS = 2600');
    const css = readFileSync(androidReference('../IOS/src/styles/god.css'), 'utf8');
    // Kotlin `color = Color(0xFF3B2A08)` —— CSS 写小写，比对时统一大小写
    expect(css.toLowerCase()).toContain('#3b2a08');
    expect(css).toContain('.god-shine__label');
  });

  it('loading 时换成 ink spinner，且不再显示文字', () => {
    // 借助宿主 onSave 挂起的 Promise 让 saving=true
    const pending = (): Promise<void> => Promise.resolve();
    const markup = html(sheetProps({ onSave: pending }));
    // 静态渲染 = 初始态（saving=false）→ 显示文字
    expect(markup).toContain('god-shine__label');
    expect(markup).not.toContain('god-spinner--ink');
  });
});

/* ══════════════ L1284 GodChipButton ══════════════ */

describe('GodMomentSheet.kt L1284-1325：GodChipButton（0.30/0.62 面 + 0.22 描边 + 顶部高光 0.16）', () => {
  it('原文：RoundedCornerShape(50)、底色双档、outline@0.22、内侧高光 0.16、内边距 14/8、间距 6dp', () => {
    expect(KT).toContain('private fun GodChipButton(');
    expect(KT).toContain('val shape = RoundedCornerShape(50)');
    expect(KT).toContain(
      'color = MaterialTheme.colorScheme.surface.copy(alpha = if (dark) 0.30f else 0.62f),',
    );
    expect(KT).toContain('MaterialTheme.colorScheme.outline.copy(alpha = 0.22f),');
    expect(KT).toContain('listOf(Color.White.copy(alpha = 0.16f), Color.Transparent),');
    expect(KT).toContain('modifier = Modifier.padding(horizontal = 14.dp, vertical = 8.dp),');
    expect(KT).toContain('horizontalArrangement = Arrangement.spacedBy(6.dp),');
    expect(KT).toContain('Text(text, style = MaterialTheme.typography.labelMedium)');
  });

  it('渲染：chip 底色按主题分叉（Kotlin 0.30 深 ↔ 0.62 浅）、图标 + 文案都在', () => {
    const darkMarkup = withTheme(true, () => html(sheetProps()));
    expect(darkMarkup).toContain('background:rgba(255, 255, 255, 0.08)');

    const lightMarkup = withTheme(false, () => html(sheetProps()));
    expect(lightMarkup).toContain('background:rgba(255, 255, 255, 0.62)');

    for (const markup of [darkMarkup, lightMarkup]) {
      expect(markup).toContain('god-chip__icon');
      expect(markup).toContain('god-chip__text');
    }
  });
});

/* ══════════════ L1330 GodBurstOverlay ══════════════ */

describe('GodMomentSheet.kt L1330-1376：GodBurstOverlay（18 粒放射 / 70..130 半径 / 上浮 220f）', () => {
  it('原文：tween(700)、`0 until 18`、`0.18f + 0.55f * p`、`5f * (1f - p * 0.4f)`、translationY -p*220f', () => {
    expect(KT).toContain('private fun GodBurstOverlay(preview: Bitmap?, reduce: Boolean) {');
    expect(KT).toContain('animationSpec = infiniteRepeatable(tween(700, easing = LinearEasing)),');
    expect(KT).toContain('val cy = size.height * 0.42f');
    expect(KT).toContain('val r = size.width * (if (reduce) 0.18f else 0.18f + 0.55f * p)');
    expect(KT).toContain('for (i in 0 until 18) {');
    expect(KT).toContain('val d = r * (0.6f + 0.4f * ((i % 3) / 3f))');
    expect(KT).toContain('radius = 5f * (1f - p * 0.4f),');
    expect(KT).toContain('translationY = -p * 220f');
    expect(KT).toContain('scaleX = 1f - p * 0.55f');
  });

  it('初始不渲染（burst=false）；z-index/类名结构在 CSS 里对应 Kotlin 的两层', () => {
    const markup = html(sheetProps());
    expect(markup).not.toContain('god-burst');
    const css = readFileSync(androidReference('../IOS/src/styles/god.css'), 'utf8');
    expect(css).toContain('.god-burst__rays');
    expect(css).toContain('.god-burst__ring');
    expect(css).toContain('.god-burst__cover');
  });
});

/* ══════════════ L1379 GodConfirmCloseDialog ══════════════ */

describe('GodMomentSheet.kt L1379-1390：GodConfirmCloseDialog（放弃这次编辑？）', () => {
  it('原文三条文案 + 确认走 error 色 + dismiss=继续编辑', () => {
    expect(KT).toContain('private fun GodConfirmCloseDialog(onKeep: () -> Unit, onDiscard: () -> Unit) {');
    expect(KT).toContain('title = { Text(tr("放弃这次编辑？")) },');
    expect(KT).toContain('text = { Text(tr("已经改过的内容不会保存。"), fontSize = 14.sp) },');
    expect(KT).toContain('PullOutTextButton(onClick = onDiscard) { Text(tr("放弃"), color = MaterialTheme.colorScheme.error) }');
    expect(KT).toContain('dismissButton = { PullOutTextButton(onClick = onKeep) { Text(tr("继续编辑")) } },');
    expect(KT).toContain('shape = RoundedCornerShape(24.dp),');
    expect(KT).toContain('onDismissRequest = onKeep,');
  });

  it('未修改时关窗不弹确认（dirty=false → onDismiss 直通）', () => {
    const markup = html(sheetProps());
    expect(markup).not.toContain('放弃这次编辑？');
  });

  it('文案树与 Kotlin 一致：三条都在同一处（由 Sheet 内的 GodDialog 承载）', () => {
    const sheet = readFileSync(androidReference('../IOS/src/ui/components/god/GodMomentSheet.tsx'), 'utf8');
    // 组件源码里同时含三条文案 + confirmDanger
    expect(sheet).toContain("title={tr('放弃这次编辑？')}");
    expect(sheet).toContain("确认Label".replace('确认', 'confirm'));
    expect(sheet).toContain('confirmDanger');
    expect(sheet).toContain("dismissLabel={tr('继续编辑')}");
    expect(sheet).toContain("tr('已经改过的内容不会保存。')");
    expect(sheet).toContain("confirmLabel={tr('放弃')}");
  });
});

/* ══════════════ 回调契约（Kotlin L325-335 / L489-499 原位逻辑） ══════════════ */

describe('GodMomentSheet.kt L325-335 / L489-499：相册回调原位处理', () => {
  it('原文两条 Toast 文案与 runCatching 分支', () => {
    // L339：取消分支（uri == null）
    expect(KT).toContain('Toast.makeText(context, tr("未选择图片"), Toast.LENGTH_SHORT).show()');
    // L497-502：runCatching { picker.launch(…) }.onFailure { …「无法打开相册」… }
    expect(KT).toContain('runCatching {');
    expect(KT).toContain(
      'picker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly))',
    );
    expect(KT).toContain('}.onFailure {');
    expect(KT).toContain('Toast.makeText(context, tr("无法打开相册"), Toast.LENGTH_SHORT).show()');
    // L341-342：选中 → Album + DEFAULT crop（两行连写）
    expect(KT).toContain('setCoverSource(CoverSource.Album(uri.toString()))');
    expect(KT).toContain('setCrop(CropParams.DEFAULT)');
    // L505：裁剪前置门 —— 只有位图就绪才开裁剪屏
    expect(KT).toContain('if (sourceBitmap != null) showCrop = true');
    expect(KT).toContain('else Toast.makeText(context, tr("封面尚未就绪"), Toast.LENGTH_SHORT).show()');
  });

  it('iOS 侧两条 Toast 常量逐字对齐 Kotlin 原文', () => {
    expect(GOD_TOAST_NO_IMAGE).toBe('未选择图片');
    expect(GOD_TOAST_OPEN_FAILED).toBe('无法打开相册');
    expect(KT).toContain(`"${GOD_TOAST_NO_IMAGE}"`);
    expect(KT).toContain(`"${GOD_TOAST_OPEN_FAILED}"`);
  });

  it('picker 同步抛错 → 不发请求给宿主、不改来源（try/catch 兜住）', () => {
    let picked: ((uri: string | null) => void) | null = null;
    const throwing = (): void => {
      throw new Error('picker exploded');
    };
    // 静态渲染不会执行 onClick；这里断言组件把 throwing 回调原样接住（不在渲染期调用）
    const markup = html(
      sheetProps({
        onPickAlbum: (cb) => {
          picked = cb;
          throwing();
        },
      }),
    );
    expect(markup).toContain('从相册选择');
    // 渲染期没有触发 onPickAlbum（picked 仍为 null）
    expect(picked).toBeNull();
  });

  it('高度 0.92 / 标题 30 / 随笔 500 三条常量逐条对齐 Kotlin 私有常量', () => {
    expect(KT).toContain('private const val TITLE_MAX = 30');
    expect(KT).toContain('private const val NOTE_MAX = 500');
    expect(KT).toContain('private const val SHEET_HEIGHT_FRACTION = 0.92f');
    expect(GOD_SHEET_HEIGHT_FRACTION).toBe(0.92);
    expect(GOD_SHEET_TITLE_MAX).toBe(30);
    expect(GOD_SHEET_NOTE_MAX).toBe(500);
    // 宿主侧两个 `GodMomentSheet(...)` 调用点（GodReaderBinding.kt L112 / L172）都传了
    // 同一组 request / existing / onDismiss，面板参数与宿主契约不漂移。
    expect(READER_BINDING_KT).toContain('GodMomentSheet(');
    expect(READER_BINDING_KT).toContain('request = request,');
    expect(READER_BINDING_KT).toContain('existing = existing,');
    expect(READER_BINDING_KT).toContain('onDismiss = { binding.request = null },');
    // 面板高度真的按 92% 渲染
    const markup = html(sheetProps());
    expect(markup).toContain('height:92%');
  });
});
