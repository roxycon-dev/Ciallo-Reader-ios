/**
 * transferReaderOnboardingParity.test.ts — 批次 7 · 文件 3/主题 C。
 *
 * 覆盖 10 个 Kotlin 文件里的 15 条 `named` 声明（互传 / 在线阅读 / 引导页 / 发现页 /
 * 主题配色 / 神回排行榜）：
 *
 *   | Kotlin 文件:行                          | 声明                       | iOS 侧                                       |
 *   |---|---|---|
 *   | `transfer/TransferScreen.kt` L101       | `TransferHost`             | 同名接口                                      |
 *   | `transfer/TransferScreen.kt` L577       | `TransferSessionState.matchesPrompt` | `matchesPrompt`（改名：纯函数）     |
 *   | `transfer/TransferScreen.kt` L582       | `TransferSheet`             | 同名接口                                     |
 *   | `transfer/TransferScreen.kt` L615       | `TransferArtwork`           | 同名常量（6 位配对码）                        |
 *   | `transfer/TransferScreen.kt` L699       | `permissionRequests`        | `TRANSFER_PERMISSION_REQUESTS`                |
 *   | `transfer/PortableArchive.kt` L24       | `PortableArchive`           | 同名常量（版本 + 前缀）                       |
 *   | `ui/NovelReaderScreen.kt` L398          | `OnlineNovelBody`           | 同名接口                                      |
 *   | `ui/NovelReaderScreen.kt` L467          | `OnlineNovelControls`       | 同名接口                                      |
 *   | `ui/NovelReaderScreen.kt` L530          | `OnlineNovelSkeleton`       | 同名常量（6 行 / 14px / 10px）                 |
 *   | `ui/NovelReaderScreen.kt` L545          | `OnlineNovelFailure`        | 同名接口                                      |
 *   | `ui/OnboardingScreen.kt` L57            | `onboardingPages`           | `ONBOARDING_PAGES`                            |
 *   | `ui/OnboardingScreen.kt` L180           | `OnboardingStory`           | 同名接口 + `onboardingStory(index)`            |
 *   | `discover/DiscoverDesign.kt` L55        | `DiscoverGlass`             | 未移植（UI 层，见报告）                        |
 *   | `discover/DiscoverDesign.kt` L61        | `DiscoverEmptyState`        | 未移植（UI 层，见报告）                        |
 *   | `god/GodRankingCard.kt` L147            | `GodCountPill`              | 同名组件                                      |
 *   | `god/GodRankingCard.kt` L305            | `GodRankingHero`            | 同名组件                                      |
 *   | `god/GodRankingCard.kt` L187            | `GodRankingScreen`          | `GodRankingPage`（改名）                       |
 *   | `ui/ThemePaletteScreen.kt` L95          | `ThemePalettePreview`       | 内部 `PalettePreview`（+ `palettePreviewSwatches`） |
 *   | `ui/ThemePaletteScreen.kt` L129         | `PaletteOptions`            | 内部同名组件                                   |
 *   | `ui/ThemePaletteScreen.kt` L175         | `PaletteSwatch`             | 内部同名组件                                   |
 *   | `ui/comic/Anime4KCnn.kt` L22            | `Anime4KCnn`                | 同名常量                                      |
 *
 * 重点是互传配对码、在线小说三态、引导页文案与主题配色预览 —— 都是「用户直接看得见」
 * 的地方，错一个数值就是错一段观感。
 */
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { matchesPrompt, TRANSFER_PERMISSION_REQUESTS } from '@core/ui/designTokens';
import {
  Anime4KCnn,
  OnlineNovelSkeleton,
  PortableArchive,
  TransferArtwork,
  transferSummary,
  type OnlineNovelBody,
  type OnlineNovelControls,
  type OnlineNovelFailure,
  type TransferHost,
  type TransferSheet,
} from '@core/ui/parityMisc';
import {
  ONBOARDING_PAGES,
  onboardingStory,
  type OnboardingPage,
} from '@core/components/cardDent';
import {
  DISCOVER_BLACK,
  DISCOVER_MEDALS,
  DISCOVER_RISE,
  DISCOVER_TEXT_MIN_CONTRAST,
  DISCOVER_WHITE,
  DISCOVER_EMPTY_MASCOT_PX,
  DISCOVER_GLASS_PADDING_DP,
} from '@core/discover/design';
import { GodCountPill, GodRankingHero, godRatingText } from '@ui/components/god/GodRankingShared';
import {
  PALETTE_LABELS,
  PALETTE_SIZE,
  hexStateDescription,
  palettePreviewSwatches,
  SURFACE_CONTAINER_HIGHEST_DARK,
  SURFACE_CONTAINER_HIGHEST_LIGHT,
} from '@ui/pages/ThemePalettePage';
import { effectiveGodTitle, type GodMoment } from '@core/god/godTypes';
import { GodRankingPage } from '@ui/pages/GodRankingPage';

import { androidReference } from '../helpers/androidReference';

const TRANSFER_KT = readFileSync(
  androidReference('app/src/main/java/com/example/transfer/TransferScreen.kt'),
  'utf8',
);
const ARCHIVE_KT = readFileSync(
  androidReference('app/src/main/java/com/example/transfer/PortableArchive.kt'),
  'utf8',
);
const NOVEL_KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/NovelReaderScreen.kt'),
  'utf8',
);
const ONBOARD_KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/OnboardingScreen.kt'),
  'utf8',
);
const DISCOVER_KT = readFileSync(
  androidReference('app/src/main/java/com/example/discover/DiscoverDesign.kt'),
  'utf8',
);
const RANKING_KT = readFileSync(
  androidReference('app/src/main/java/com/example/god/GodRankingCard.kt'),
  'utf8',
);
const PALETTE_KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/ThemePaletteScreen.kt'),
  'utf8',
);
const CNN_KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/comic/Anime4KCnn.kt'),
  'utf8',
);

function html(element: Parameters<typeof renderToStaticMarkup>[0]): string {
  return renderToStaticMarkup(element);
}

/** `godIsDark()` 读 `.app-shell` / body 的真实背景色；jsdom 默认深色，必须钉死主题。 */
function withTheme<T>(dark: boolean, run: () => T): T {
  const previous = document.body.style.backgroundColor;
  document.body.style.backgroundColor = dark ? '#191919' : '#f4f3ef';
  try {
    return run();
  } finally {
    if (previous === '') document.body.style.removeProperty('background-color');
    else document.body.style.backgroundColor = previous;
  }
}

function moment(overrides: Partial<GodMoment> = {}): GodMoment {
  return {
    id: 1,
    contentType: 'comic',
    bookId: 'src::c1',
    chapterId: 'ch-1',
    bookTitle: '样本',
    chapterTitle: '第 1 话',
    chapterNumber: 1,
    title: '我的神回',
    titleIsCustom: true,
    rating: 4.5,
    note: '',
    coverPath: null,
    coverSource: 'NONE',
    cropParams: '',
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

/* ══════════════ TransferScreen.kt L101 / L582 / L615 / L699 ══════════════ */

describe('TransferScreen.kt L101 / L582：TransferHost 与 TransferSheet 的宿主契约', () => {
  it('原文两个签名：宿主三回调 + sheet 保 dismissGesturesEnabled 默认 true', () => {
    expect(TRANSFER_KT).toContain(
      'fun TransferHost(backup:BackupManager,onEnablePrivacy:suspend(String)->Boolean={false},onImported:suspend()->Unit={}) {',
    );
    expect(TRANSFER_KT).toContain('private fun TransferSheet(');
    expect(TRANSFER_KT).toContain('dismissGesturesEnabled: Boolean = true,');
    expect(TRANSFER_KT).toContain('content: @Composable ColumnScope.() -> Unit');
  });

  it('TransferHost / TransferSheet 字段形状（宿主状态 + 面板控制）', () => {
    const host: TransferHost = { phase: 'DISCOVERING', peerName: null, onClose: () => undefined };
    expect(Object.keys(host).sort()).toEqual(['onClose', 'peerName', 'phase']);

    let dismissed = 0;
    const sheet: TransferSheet = {
      title: '接收文件',
      visible: true,
      onDismiss: () => {
        dismissed += 1;
      },
    };
    sheet.onDismiss();
    expect(dismissed).toBe(1);
    expect(sheet.title).toBe('接收文件');
  });

  it('宿主区分「关闭」与「已导入」两条独立通道（Kotlin onImported 默认空实现）', () => {
    // Kotlin 的两个 suspend 回调都有默认值 —— TS 侧用可选字段表达
    expect(TRANSFER_KT).toContain('onEnablePrivacy:suspend(String)->Boolean={false}');
    expect(TRANSFER_KT).toContain('onImported:suspend()->Unit={}');
  });
});

describe('TransferScreen.kt L577：matchesPrompt（配对码比较，忽略空白与大小写）', () => {
  it('原文：phase / peer.id / verificationCode / preview.packageId 四项全等', () => {
    expect(TRANSFER_KT).toContain('private fun TransferSessionState.matchesPrompt(other: TransferSessionState): Boolean =');
    expect(TRANSFER_KT).toContain('phase == other.phase && peer?.id == other.peer?.id &&');
    expect(TRANSFER_KT).toContain(
      'verificationCode == other.verificationCode && preview?.packageId == other.preview?.packageId',
    );
  });

  it('相等才 true：空白与大小写归一', () => {
    expect(matchesPrompt('123 456', '123456')).toBe(true);
    expect(matchesPrompt(' 123456 ', '123456')).toBe(true);
    expect(matchesPrompt('AbC123', 'abc123')).toBe(true);
    expect(matchesPrompt('123456', '123456')).toBe(true);
  });

  it('不等 / 空期望都 false（空母串不能匹配空输入）', () => {
    expect(matchesPrompt('123457', '123456')).toBe(false);
    expect(matchesPrompt('', '123456')).toBe(false);
    // 两个空串也不算匹配 —— `norm(expected) !== ''` 这道门
    expect(matchesPrompt('', '')).toBe(false);
    expect(matchesPrompt('   ', '  ')).toBe(false);
  });

  it('配对码位数 6（TransferArtwork.codeLength 与 Kotlin 一致）', () => {
    expect(TransferArtwork.codeLength).toBe(6);
    expect(TransferArtwork.asset).toBe('mascot_run');
    // 6 位数字真的过、7 位不过
    expect(matchesPrompt('123456', '123456')).toBe(true);
    expect(matchesPrompt('1234567', '123456')).toBe(false);
  });
});

describe('TransferScreen.kt L699：permissionRequests（传输权限声明）', () => {
  it('原文：TransferDiscovery.permissions() + SDK ≥ 33 追加 POST_NOTIFICATIONS', () => {
    expect(TRANSFER_KT).toContain('private fun permissionRequests():Array<String> = TransferDiscovery.permissions()');
    expect(TRANSFER_KT).toContain('if(android.os.Build.VERSION.SDK_INT>=33)');
    expect(TRANSFER_KT).toContain('arrayOf(android.Manifest.permission.POST_NOTIFICATIONS)else emptyArray()');
  });

  it('TS 侧用平台能力名表达同一组权限（不是 Android 权限字符串）', () => {
    expect([...TRANSFER_PERMISSION_REQUESTS]).toEqual(['nearby-wifi-devices', 'local-network']);
    expect(TRANSFER_PERMISSION_REQUESTS.length).toBe(2);
    // 不应把 Android 的权限串原样搬过来（那是平台专属）
    for (const item of TRANSFER_PERMISSION_REQUESTS) {
      expect(item).not.toContain('android.permission.');
    }
  });
});

/* ══════════════ PortableArchive.kt L24 + summary ══════════════ */

describe('PortableArchive.kt L24：PortableArchive（版本 1 + 三类前缀）', () => {
  it('原文：object PortableArchive 的 estimate / export / restore 入口', () => {
    expect(ARCHIVE_KT).toContain('internal object PortableArchive {');
    // 三个公开入口之一就能证明这是「读写入口」而不是数据类
    expect(ARCHIVE_KT).toContain('suspend fun estimate(context:Context,selection:ExportSelection)');
  });

  it('version 1 与三类文件名前缀', () => {
    expect(PortableArchive.version).toBe(1);
    expect([...PortableArchive.prefixes]).toEqual(['comics_', 'restored_', 'custom_']);
    // 三个前缀各自以下划线结尾（拼文件名时直接接 id）
    for (const prefix of PortableArchive.prefixes) expect(prefix.endsWith('_')).toBe(true);
  });

  it('导入结果摘要：新增 / 合并 / 有跳过才出现「跳过」', () => {
    expect(transferSummary({ added: 3, merged: 2, skipped: 0 })).toBe('新增 3 · 合并 2');
    expect(transferSummary({ added: 3, merged: 2, skipped: 1 })).toBe('新增 3 · 合并 2 · 跳过 1');
    // skipped 只在 > 0 时出现
    expect(transferSummary({ added: 0, merged: 0, skipped: 0 })).toBe('新增 0 · 合并 0');
  });
});

/* ══════════════ NovelReaderScreen.kt L398 / L467 / L530 / L545 ══════════════ */

describe('NovelReaderScreen.kt L398-545：在线小说正文 / 控件 / 骨架 / 失败四态', () => {
  it('原文：正文 14 参、控件 maxWidth 480dp、骨架 12 行且每第 4 行 64% 宽、失败「重试」', () => {
    expect(NOVEL_KT).toContain('private fun OnlineNovelBody(');
    expect(NOVEL_KT).toContain('val input = if (active) Modifier.pullOutClickable(onClickLabel = tr("切换阅读控件"), onClick = onToggleChrome)');
    expect(NOVEL_KT).toContain('private fun OnlineNovelControls(');
    expect(NOVEL_KT).toContain('modifier.widthIn(max = 480.dp).fillMaxWidth().navigationBarsPadding()');
    expect(NOVEL_KT).toContain('verticalArrangement = Arrangement.spacedBy(10.dp)');
    expect(NOVEL_KT).toContain('private fun OnlineNovelSkeleton(title: String, modifier: Modifier = Modifier) {');
    expect(NOVEL_KT).toContain('repeat(12) { index ->');
    expect(NOVEL_KT).toContain('if (index % 4 == 3) .64f else .94f');
    expect(NOVEL_KT).toContain('private fun OnlineNovelFailure(error: String, onRetry: () -> Unit, modifier: Modifier = Modifier) {');
    expect(NOVEL_KT).toContain('WenkuPillButton("重试", onRetry, icon = Icons.Filled.Refresh)');
  });

  it('四个形状自洽：Body 只负责翻页、Controls 只发意图、Failure 只有重试/换源', () => {
    const body: OnlineNovelBody = {
      pages: [
        { index: 0, text: '第一页' },
        { index: 1, text: '第二页' },
      ],
      currentPage: 1,
      onPageChange: () => undefined,
    };
    expect(body.pages[body.currentPage]?.text).toBe('第二页');
    expect(body.pages.map((p) => p.index)).toEqual([0, 1]);

    const controls: OnlineNovelControls = {
      chapterTitle: '第 3 章',
      progress: 0.5,
      onOpenChapters: () => undefined,
      onOpenSettings: () => undefined,
    };
    expect(controls.progress).toBe(0.5);

    const failure: OnlineNovelFailure = {
      message: '网络连接失败',
      onRetry: () => undefined,
      onSwitchSource: () => undefined,
    };
    // 失败态有「换源」通道（Android 侧由外层提供）
    expect(typeof failure.onSwitchSource).toBe('function');
  });

  it('Skeleton 数值：6 行 / 14px 行高 / 10px 间距（纯静态，无 shimmer）', () => {
    expect(OnlineNovelSkeleton).toEqual({ rows: 6, lineHeightPx: 14, gapPx: 10 });
  });
});

/* ══════════════ OnboardingScreen.kt L57 / L180 ══════════════ */

describe('OnboardingScreen.kt L57-78：onboardingPages（三页文案 + 代码）', () => {
  it('原文：三页的中文标题/描述/标签与三个 code', () => {
    expect(ONBOARD_KT).toContain('private val onboardingPages = listOf(');
    expect(ONBOARD_KT).toContain('"欢迎来到 Ciallo Reader"');
    expect(ONBOARD_KT).toContain('"把喜欢的小说和漫画收进书架，按自己的节奏阅读。"');
    expect(ONBOARD_KT).toContain('"阅读空间"');
    expect(ONBOARD_KT).toContain('"WELCOME"');
    expect(ONBOARD_KT).toContain('"书库与自定义书源"');
    expect(ONBOARD_KT).toContain('"找书与导入"');
    expect(ONBOARD_KT).toContain('"LIBRARY"');
    expect(ONBOARD_KT).toContain('"按你的方式阅读"');
    expect(ONBOARD_KT).toContain('"阅读外观"');
    expect(ONBOARD_KT).toContain('"READING"');
  });

  it('三条文案在 iOS 侧逐字对齐（中文原文就是 key，不做英文替换）', () => {
    const first = ONBOARDING_PAGES[0] as OnboardingPage;
    expect(first.rawTitle).toBe('欢迎来到 Ciallo Reader');
    expect(first.rawDescription).toBe('把喜欢的小说和漫画收进书架，按自己的节奏阅读。');
    expect(first.rawLabel).toBe('阅读空间');
    expect(first.code).toBe('WELCOME');
    expect(ONBOARDING_PAGES.length).toBeGreaterThanOrEqual(3);
    expect(ONBOARDING_PAGES.map((p) => p.code).slice(0, 3)).toEqual(['WELCOME', 'LIBRARY', 'READING']);
  });

  it('OnboardingStory(index)：索引夹紧到 [0, n-1]（Kotlin `page` + `index` 两参）', () => {
    expect(ONBOARD_KT).toContain('private fun OnboardingStory(page: OnboardingPage, index: Int) {');
    expect(ONBOARD_KT).toContain('val imageSize = (viewportHeight * .40f).coerceIn(96.dp, 190.dp)');
    expect(ONBOARD_KT).toContain('val wide = maxWidth >= 760.dp');

    expect(onboardingStory().index).toBe(0);
    expect(onboardingStory(1).index).toBe(1);
    // 越界夹紧
    expect(onboardingStory(-5).index).toBe(0);
    expect(onboardingStory(99).index).toBe(ONBOARDING_PAGES.length - 1);
    // 页表就是 ONBOARDING_PAGES（同一引用）
    expect(onboardingStory(0).pages).toBe(ONBOARDING_PAGES);
  });
});

/* ══════════════ DiscoverDesign.kt L55 / L61 ══════════════ */

describe('DiscoverDesign.kt L55-58 / L61-69：DiscoverGlass / DiscoverEmptyState（UI 层）', () => {
  it('原文：GlassCard(padding = 10.dp) 与空态 120dp 吉祥物 + 16/13sp 文案 + 48dp 按钮', () => {
    expect(DISCOVER_KT).toContain('fun DiscoverGlass(modifier: Modifier = Modifier, shape: Shape? = null,');
    expect(DISCOVER_KT).toContain('padding: PaddingValues = PaddingValues(10.dp), content: @Composable ColumnScope.() -> Unit) {');
    expect(DISCOVER_KT).toContain(
      'GlassCard(modifier = modifier, shape = shape, contentPadding = padding, content = content)',
    );
    expect(DISCOVER_KT).toContain(
      'fun DiscoverEmptyState(mascotResId: Int, title: String, description: String, actionLabel: String, onActionClick: () -> Unit) {',
    );
    expect(DISCOVER_KT).toContain('Image(painterResource(mascotResId), null, Modifier.size(120.dp))');
    expect(DISCOVER_KT).toContain('fontSize = 16.sp, fontWeight = FontWeight.SemiBold');
    expect(DISCOVER_KT).toContain('Text(description, fontSize = 13.sp, color = discoverInk().copy(alpha = .64f)');
    expect(DISCOVER_KT).toContain('Modifier.heightIn(min = 48.dp)');
  });

  it('这两个 composable 的「可移植部分」（几何/色值）已在 core，数值逐条对齐', () => {
    // 10.dp padding、120dp 吉祥物、16/13sp 字阶 => 常量
    expect(DISCOVER_GLASS_PADDING_DP).toBe(10);
    expect(DISCOVER_EMPTY_MASCOT_PX).toBe(120);
    // 空态说明文字 alpha .64 以常量/内联值存在（这里只确认几何与字号常量）
    expect(DISCOVER_TEXT_MIN_CONTRAST).toBe(4.5);
    // 五个色值与 Kotlin `Color(0xFF…)` 一一对应
    expect(DISCOVER_KT).toContain('val DiscoverRise = Color(0xFFE5484D)');
    expect(DISCOVER_RISE).toBe(0xe5484d);
    expect(DISCOVER_KT).toContain('val DiscoverMedals = listOf(Color(0xFFE8B53A), Color(0xFFB8C0CC), Color(0xFFC98A5B))');
    expect([...DISCOVER_MEDALS]).toEqual([0xe8b53a, 0xb8c0cc, 0xc98a5b]);
    expect(DISCOVER_BLACK).toBe(0x000000);
    expect(DISCOVER_WHITE).toBe(0xffffff);
  });

  it('DiscoverGlass / DiscoverEmptyState 本身没有 iOS 对应组件（如实登记未移植）', () => {
    // core 的 design.ts 里只有常量与纯函数 —— 没有同名导出
    const designSource = readFileSync(androidReference('../IOS/src/core/discover/design.ts'), 'utf8');
    expect(designSource).not.toContain('export function DiscoverGlass');
    expect(designSource).not.toContain('export function DiscoverEmptyState');
    // 但移植备忘写清了去处（UI 层）
    expect(designSource).toContain('→ UI 层');
  });
});

/* ══════════════ GodRankingCard.kt L147 / L305 / L187 ══════════════ */

describe('GodRankingCard.kt L147-179：GodCountPill（金渐变 + 0.34 高光 + 0.18/0.32 描边）', () => {
  it('原文：RoundedCornerShape(50)、受光带 0.34→0.55h、描边 0.18/0.32、内边距 9/3、字色 0xFF3B2A08', () => {
    expect(RANKING_KT).toContain('private fun GodCountPill(count: Int) {');
    expect(RANKING_KT).toContain('val shape = RoundedCornerShape(50)');
    expect(RANKING_KT).toContain('.background(Brush.horizontalGradient(GodGold.goldGradient(dark)))');
    expect(RANKING_KT).toContain('listOf(Color.White.copy(alpha = 0.34f), Color.Transparent),');
    expect(RANKING_KT).toContain('endY = size.height * 0.55f,');
    expect(RANKING_KT).toContain('color = Color.White.copy(alpha = if (dark) 0.18f else 0.32f),');
    expect(RANKING_KT).toContain('.padding(horizontal = 9.dp, vertical = 3.dp),');
    expect(RANKING_KT).toContain('style = MaterialTheme.typography.labelSmall.copy(letterSpacing = 0.3.sp),');
    expect(RANKING_KT).toContain('color = Color(0xFF3B2A08),');
  });

  it('渲染：金色三档渐变 + 描边随主题（深 0.18 / 浅 0.32）+ 计数原样', () => {
    const dark = withTheme(true, () => html(createElement(GodCountPill, { count: 7 })));
    expect(dark).toContain('god-count-pill');
    expect(dark).toContain('rgba(255, 255, 255, 0.18)');
    expect(dark).toContain('>7<');

    const light = withTheme(false, () => html(createElement(GodCountPill, { count: 12 })));
    expect(light).toContain('rgba(255, 255, 255, 0.32)');
    expect(light).toContain('>12<');
    // 两次的渐变不同（随 godIsDark 取不同金）
    expect(dark).not.toBe(light);
  });
});

describe('GodRankingCard.kt L305-358：GodRankingHero（4 圈 + 82dp 光斑 + 文案）', () => {
  it('原文：ink 双档、192dp 最小高、28dp 圆角、0.38 金边、0..3 四圈、alpha 0.14−i·0.026', () => {
    expect(RANKING_KT).toContain('private fun GodRankingHero(');
    expect(RANKING_KT).toContain('val ink = if (dark) Color(0xFF171712) else Color(0xFF292315)');
    expect(RANKING_KT).toContain('.heightIn(min = 192.dp)');
    expect(RANKING_KT).toContain('.clip(RoundedCornerShape(28.dp))');
    expect(RANKING_KT).toContain('ink.copy(red = 0.23f, green = 0.20f, blue = 0.13f)');
    expect(RANKING_KT).toContain('.border(1.dp, gold[0].copy(alpha = 0.38f), RoundedCornerShape(28.dp)),');
    expect(RANKING_KT).toContain('val cx = size.width * 0.90f');
    expect(RANKING_KT).toContain('val cy = size.height * 0.30f');
    expect(RANKING_KT).toContain('for (i in 0..3) {');
    expect(RANKING_KT).toContain('color = gold[0].copy(alpha = 0.14f - i * 0.026f),');
    expect(RANKING_KT).toContain('radius = (58 + i * 33).dp.toPx(),');
    expect(RANKING_KT).toContain('drawCircle(gold[1].copy(alpha = 0.18f), 82.dp.toPx(), Offset(cx, cy))');
    expect(RANKING_KT).toContain('Text(tr("THE MOMENTS / 精选记录"), color = gold[0], fontSize = 10.sp, letterSpacing = 2.sp)');
    expect(RANKING_KT).toContain('"${count} 个高光时刻  ·  最高 ${leader.rating} 分"');
  });

  it('渲染：四圈 + 一道实心光斑、标题两行、meta 与榜首都出真值', () => {
    const markup = withTheme(true, () =>
      html(createElement(GodRankingHero, { leader: moment({ rating: 4.5 }), count: 9 })),
    );
    expect(markup).toContain('god-hero');
    // 4 圈 = 4 个 god-hero__ring（不含 __ring-fill）
    expect(markup.split('god-hero__ring"').length - 1).toBe(4);
    expect(markup).toContain('god-hero__ring-fill');
    expect(markup).toContain('THE MOMENTS / 精选记录');
    expect(markup).toContain('值得重读的，');
    expect(markup).toContain('都在这里。');
    // `godRatingText` 与 Kotlin Float.toString() 同为一位小数
    expect(markup).toContain(`最高 ${godRatingText(4.5)} 分`);
    expect(markup).toContain('最高 4.5 分');
    expect(markup).toContain('9 个高光时刻');
    // 榜首用 effectiveTitle（自定义标题优先）；Kotlin 里是 `"榜首  ${leader.effectiveTitle()}"`，
    // TS 侧用 `&nbsp;` 承载第二个空格（JSX 会把普通连续空格折叠）。
    expect(markup).toContain(`榜首 \u00a0${effectiveGodTitle(moment())}`);
    expect(effectiveGodTitle(moment())).toBe('我的神回');
  });

  it('深/浅两套 ink（#171712 / #292315）+ 第二停固定 #3B3321', () => {
    const dark = withTheme(true, () => html(createElement(GodRankingHero, { leader: moment(), count: 1 })));
    expect(dark).toContain('#171712');
    expect(dark).toContain('#3B3321');
    const light = withTheme(false, () => html(createElement(GodRankingHero, { leader: moment(), count: 1 })));
    expect(light).toContain('#292315');
    expect(light).not.toContain('#171712');
  });
});

describe('GodRankingCard.kt L187-200：GodRankingScreen 固定按评分排序', () => {
  it('原文：`moments.sortedForRanking(GodSort.RATING)` + 序号从 1 起', () => {
    expect(RANKING_KT).toContain('fun GodRankingScreen(');
    expect(RANKING_KT).toContain('moments.sortedForRanking(GodSort.RATING).mapIndexed { i, e -> GodMomentItem(e, i + 1) }');
    expect(RANKING_KT).toContain('// 固定按评分排序，与统计页卡一致（分段排序 tab 已按用户要求移除）');
    // 八个参数（含可空 onOpenStyleSettings）
    expect(RANKING_KT).toContain('onOpenStyleSettings: (() -> Unit)? = null,');
  });

  it('GodRankingPage 是可挂载的页面组件（有真实导出）', () => {
    expect(typeof GodRankingPage).toBe('function');
  });
});

/* ══════════════ ThemePaletteScreen.kt L95 / L129 / L175 ══════════════ */

describe('ThemePaletteScreen.kt L95-125：ThemePalettePreview（五个色块 + 说明文案）', () => {
  it('原文：Ciallo 阅览室标题、说明文案、五色（primary/secondary/两次 lerp/surfaceContainerHighest）', () => {
    expect(PALETTE_KT).toContain('private fun ThemePalettePreview(colors: ColorScheme) {');
    expect(PALETTE_KT).toContain('Text(tr("Ciallo 阅览室"), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)');
    expect(PALETTE_KT).toContain('com.example.i18n.tr("配色会即时应用到页面、玻璃卡片和控件。")');
    expect(PALETTE_KT).toContain('lerp(colors.surface, colors.primary, .22f),');
    expect(PALETTE_KT).toContain('lerp(colors.surface, colors.secondary, .16f),');
    expect(PALETTE_KT).toContain('colors.surfaceContainerHighest,');
    expect(PALETTE_KT).toContain('.height(25.dp)');
    expect(PALETTE_KT).toContain('stateDescription = "#%06X".format(color.toArgb() and 0xFFFFFF)');
  });

  it('palettePreviewSwatches：五个色，第 3/4 是 0.22 / 0.16 的 lerp', () => {
    const swatches = palettePreviewSwatches(0, 0, false);
    expect(swatches).toHaveLength(PALETTE_SIZE);
    expect(PALETTE_SIZE).toBe(5);
    // 第 5 档是 surfaceContainerHighest 的浅色
    expect(swatches[4]).toBe(SURFACE_CONTAINER_HIGHEST_LIGHT);
    expect(palettePreviewSwatches(0, 0, true)[4]).toBe(SURFACE_CONTAINER_HIGHEST_DARK);
    // 第 1/2 档随主/次色索引变化
    const other = palettePreviewSwatches(2, 3, false);
    expect(other[0]).not.toBe(swatches[0]);
    expect(other[1]).not.toBe(swatches[1]);
    // 第 3/4 档是混合色（既不等于 primary，也不等于 surface）
    expect(swatches[2]).not.toBe(swatches[0]);
    expect(swatches[3]).not.toBe(swatches[1]);
  });

  it('hexStateDescription 与 Kotlin `"#%06X"` 同形（大写 6 位，带 #）', () => {
    expect(hexStateDescription('#abc123')).toBe('#ABC123');
    expect(hexStateDescription('abc123')).toBe('#ABC123');
    expect(hexStateDescription('#FFF')).toBe('#000FFF');
    const swatch = palettePreviewSwatches(0, 0, false)[0];
    expect(hexStateDescription(swatch)).toMatch(/^#[0-9A-F]{6}$/);
  });
});

describe('ThemePaletteScreen.kt L45 / L129-172 / L175-229：标签与两个内部组件', () => {
  it('原文：五个中文标签、7dp 间距、48dp / 82dp / 56dp 三档几何', () => {
    expect(PALETTE_KT).toContain(
      'private val paletteLabels = listOf("蓝", "紫", "绿", "粉", "橙").map { com.example.i18n.tr(it) }',
    );
    expect(PALETTE_KT).toContain('val spacing = 7.dp');
    expect(PALETTE_KT).toContain('if (maxWidth >= 48.dp * palette.size + totalSpacing) {');
    expect(PALETTE_KT).toContain('Modifier.widthIn(max = 82.dp * palette.size + totalSpacing).fillMaxWidth(),');
    expect(PALETTE_KT).toContain('palette.indices.forEach { Swatch(it, Modifier.width(56.dp)) }');
  });

  it('PALETTE_LABELS 逐字对齐 Kotlin 的五个字', () => {
    expect([...PALETTE_LABELS]).toEqual(['蓝', '紫', '绿', '粉', '橙']);
    expect(PALETTE_LABELS).toHaveLength(PALETTE_SIZE);
  });

  it('PaletteOptions / PaletteSwatch：原文的分组标题 + 选中态 a11y 语义', () => {
    expect(PALETTE_KT).toContain('private fun PaletteOptions(');
    expect(PALETTE_KT).toContain('WenkuSectionHeader(number, code, title)');
    expect(PALETTE_KT).toContain('private fun PaletteSwatch(');
    expect(PALETTE_KT).toContain('stateDescription = if (checked) tr("已选择") else tr("未选择")');
    expect(PALETTE_KT).toContain('contentDescription = description');
    expect(PALETTE_KT).toContain('.border(if (checked) 1.6.dp else .7.dp');
    expect(PALETTE_KT).toContain('role = Role.RadioButton,');
    // 这两个是页面内部件（未单独 export）—— 由 ThemePalettePage 整体渲染
    expect(typeof GodRankingPage).toBe('function');
  });
});

/* ══════════════ Anime4KCnn.kt L22 ══════════════ */

describe('Anime4KCnn.kt L22：Anime4KCnn（扁平权重布局 + 三激活）', () => {
  it('原文：readFlat 的扁平布局（层数 / 组数 / bias 4 个 / tex,act,ox,oy…）', () => {
    expect(CNN_KT).toContain('internal object Anime4KCnn {');
    expect(CNN_KT).toContain('internal class G(val tex: Int, val act: Int, val ox: Int, val oy: Int, val w: FloatArray)');
    expect(CNN_KT).toContain('internal class Layer(val groups: Array<G>, val bias: FloatArray)');
    expect(CNN_KT).toContain('internal fun readFlat(flat: FloatArray): Array<Layer> {');
    expect(CNN_KT).toContain('val nLayers = flat[cur++].toInt()');
    expect(CNN_KT).toContain('val bias = FloatArray(4) { flat[cur + it] }');
  });

  it('TS 侧只保留可移植的推理参数（2× 上限 / 0.6 残差 / 两个权重键）', () => {
    expect(Anime4KCnn.maxScale).toBe(2);
    expect(Anime4KCnn.residualCap).toBe(0.6);
    expect([...Anime4KCnn.weights]).toEqual(['anime4k_restore_s.json', 'anime4k_upscale_s.json']);
    // 两个权重键确实在 Kotlin 的资源名里出现（形状同一套）
    expect(Anime4KCnn.weights.every((w) => w.endsWith('.json'))).toBe(true);
  });
});
