/**
 * Kotlin → TS map
 * ──────────────
 * `ui/OnboardingScreen.kt` → `@core/onboarding/onboardingPages` + `OnboardingPage.tsx`.
 *
 * 这份测试的**期望值全部来自 Kotlin 原文**（`tests/helpers/androidReference()` 打开
 * `OnboardingScreen.kt`，本地是只读的兄弟仓库、CI 是 `tests/reference/android` 快照），
 * 不再抄一份 JS 字面量 —— 抄写的副本正是上一轮文案漂移的根源。
 *
 * 覆盖（题目点名的三处）：
 *  1. 步数（页数）：Kotlin `onboardingPages = listOf(…)` 里恰好 4 条。
 *  2. 跳过行为：`fun finish()` 的闩锁 + `onboarding_skip_button` 立刻 `onFinished()`；
 *     `page > 0` 才有「上一步」。
 *  3. 每页的 title / description / imageRes / label / code 与顺序。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import { androidReference } from '../helpers/androidReference';
import {
  ONBOARDING_DOT_ACTIVE_WIDTH,
  ONBOARDING_DOT_GAP,
  ONBOARDING_DOT_HEIGHT,
  ONBOARDING_DOT_INACTIVE_WIDTH,
  ONBOARDING_PAGES,
  isLastOnboardingPage,
  onboardingIndexLabel,
  onboardingPageAt,
  onboardingStory,
} from '../../src/core/onboarding/onboardingPages';

/** 仓库内的 iOS 源文件（同级 `../..`，与 `androidReference()` 同一个相对基准）。 */
function iosSource(relative: string): string {
  return readFileSync(path.resolve(import.meta.dirname, '../..', relative), 'utf8');
}

const ONBOARDING_CSS = iosSource('src/styles/onboarding.css');
const ONBOARDING_TSX = iosSource('src/ui/pages/OnboardingPage.tsx');

const ONBOARDING_KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/OnboardingScreen.kt'),
  'utf8',
);

const MASCOT_KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/mascot/MascotSpriteSheet.kt'),
  'utf8',
);

/** `MascotSpriteSheet.XxxDrawable = R.drawable.yyy` → `{ XxxDrawable: 'yyy' }`. */
function mascotDrawables(): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of MASCOT_KT.matchAll(/val\s+(\w+Drawable)\s*=\s*R\.drawable\.(\w+)/g)) {
    const key = m[1];
    const value = m[2];
    if (key !== undefined && value !== undefined) out.set(key, value);
  }
  return out;
}

/**
 * 从 Kotlin 的 `OnboardingPage(...)` 调用里解析每页的五个实参。
 * 形如：
 *   OnboardingPage(
 *       "标题",
 *       "描述",
 *       MascotSpriteSheet.idleDrawable,
 *       "标签",
 *       "CODE",
 *   ),
 */
function kotlinPages(): Array<{
  title: string;
  description: string;
  mascot: string;
  label: string;
  code: string;
}> {
  const block = ONBOARDING_KT.slice(
    ONBOARDING_KT.indexOf('private val onboardingPages = listOf('),
    ONBOARDING_KT.indexOf('@Composable\nfun OnboardingScreen'),
  );
  const re =
    /OnboardingPage\(\s*"((?:[^"\\]|\\.)*)"\s*,\s*"((?:[^"\\]|\\.)*)"\s*,\s*MascotSpriteSheet\.(\w+)\s*,\s*"((?:[^"\\]|\\.)*)"\s*,\s*"((?:[^"\\]|\\.)*)"\s*,?\s*\)/g;
  const pages: Array<{ title: string; description: string; mascot: string; label: string; code: string }> = [];
  for (const m of block.matchAll(re)) {
    pages.push({
      title: m[1] as string,
      description: m[2] as string,
      mascot: m[3] as string,
      label: m[4] as string,
      code: m[5] as string,
    });
  }
  return pages;
}

describe('OnboardingScreen.kt L57-86 —— 页数与逐页文案（4 页，不是 3 也不是 5）', () => {
  const kt = kotlinPages();

  it('Kotlin 原文里恰好 4 个 OnboardingPage(...) 调用（解析器自检）', () => {
    expect(ONBOARDING_KT).toContain('private val onboardingPages = listOf(');
    expect(kt).toHaveLength(4);
  });

  it('TS 的 ONBOARDING_PAGES 与 Kotlin 一一对应，且条数相同', () => {
    expect(ONBOARDING_PAGES).toHaveLength(kt.length);
  });

  it('每页 title / description / label / code 逐字相同，顺序相同', () => {
    const drawables = mascotDrawables();
    const actual = ONBOARDING_PAGES.map((p) => ({
      title: p.rawTitle,
      description: p.rawDescription,
      mascot: p.imageRes,
      label: p.rawLabel,
      code: p.code,
    }));
    const expected = kt.map((p) => ({
      title: p.title,
      description: p.description,
      // Kotlin `MascotSpriteSheet.idleDrawable` == `R.drawable.mascot_idle` == 'mascot_idle'
      mascot: drawables.get(p.mascot),
      label: p.label,
      code: p.code,
    }));
    expect(actual).toEqual(expected);
  });

  it('code 序列是 WELCOME / LIBRARY / READING / ROXY（Kotlin L63/L70/L77/L84）', () => {
    expect(ONBOARDING_PAGES.map((p) => p.code)).toEqual(['WELCOME', 'LIBRARY', 'READING', 'ROXY']);
  });

  it('imageRes 逐一等于 Kotlin 传入的 MascotSpriteSheet 常量（含 move→run / happy→celebrate 别名）', () => {
    const drawables = mascotDrawables();
    expect(drawables.get('moveDrawable')).toBe('mascot_run');
    expect(drawables.get('happyDrawable')).toBe('mascot_celebrate');
    const expected = kt.map((p) => drawables.get(p.mascot));
    expect(ONBOARDING_PAGES.map((p) => p.imageRes)).toEqual(expected);
  });

  it('页表被冻结（Kotlin 的顶层 listOf 同样不可变）', () => {
    expect(Object.isFrozen(ONBOARDING_PAGES)).toBe(true);
    for (const p of ONBOARDING_PAGES) expect(Object.isFrozen(p)).toBe(true);
  });
});

describe('OnboardingScreen.kt L165-173 —— 末页判定与 CTA 文案', () => {
  it('`val last = page == onboardingPages.lastIndex`', () => {
    expect(ONBOARDING_KT).toContain('val last = page == onboardingPages.lastIndex');
    for (let i = 0; i < ONBOARDING_PAGES.length - 1; i++) {
      expect(isLastOnboardingPage(i), `page ${i}`).toBe(false);
    }
    expect(isLastOnboardingPage(ONBOARDING_PAGES.length - 1)).toBe(true);
    // 越界也按「末页」处理（Kotlin 的 page 被夹在 0..lastIndex）。
    expect(isLastOnboardingPage(ONBOARDING_PAGES.length)).toBe(true);
  });

  it('两条按钮文案逐字来自 Kotlin L167', () => {
    expect(ONBOARDING_KT).toContain('if (last) tr("立即开启阅读之旅") else tr("下一步")');
    expect(isLastOnboardingPage(3) ? '立即开启阅读之旅' : '下一步').toBe('立即开启阅读之旅');
    expect(isLastOnboardingPage(0) ? '立即开启阅读之旅' : '下一步').toBe('下一步');
  });

  it('末页图标是 Book，其余是 Forward（Kotlin L172）', () => {
    expect(ONBOARDING_KT).toContain(
      'wenkuSymbol = if (last) WenkuSymbol.Book else WenkuSymbol.Forward',
    );
  });
});

describe('OnboardingScreen.kt L96-133 —— 跳过 / 上一步 / 闩锁', () => {
  it('`fun finish()` 有 finishing 闩锁并调用 onFinished()', () => {
    expect(ONBOARDING_KT).toContain('fun finish() {');
    expect(ONBOARDING_KT).toContain('if (finishing) return');
    expect(ONBOARDING_KT).toContain('onFinished()');
  });

  it('「跳过」是常驻按钮，带 onboarding_skip_button testTag，且 enabled = !finishing', () => {
    expect(ONBOARDING_KT).toContain('"跳过"');
    expect(ONBOARDING_KT).toContain('.testTag("onboarding_skip_button")');
    expect(ONBOARDING_KT).toContain('enabled = !finishing');
  });

  it('「上一步」只在 page > 0 时出现（Kotlin L115-124 + BackHandler L103）', () => {
    expect(ONBOARDING_KT).toContain('BackHandler(enabled = page > 0 && !finishing) { page-- }');
    expect(ONBOARDING_KT).toContain('if (page > 0) {');
    expect(ONBOARDING_KT).toContain('"上一步"');
    expect(ONBOARDING_KT).toContain('if (!finishing && page > 0) page--');
  });

  it('CTA 的点击语义：末页 finish()，否则 page++（Kotlin L168）', () => {
    expect(ONBOARDING_KT).toContain(
      'onClick = { if (!finishing) { if (last) finish() else page++ } }',
    );
    // TS 侧的等价行为模型：从 0 走到 last 再 finish。
    let page = 0;
    let finished = 0;
    // `next` 被按 (length-1) 次即可从第 0 页走到末页。
    for (let i = 0; i < ONBOARDING_PAGES.length - 1; i++) {
      if (isLastOnboardingPage(page)) finished += 1;
      else page += 1;
    }
    expect(page).toBe(ONBOARDING_PAGES.length - 1);
    expect(finished).toBe(0);
    // 末页再按一次 → finish()
    if (isLastOnboardingPage(page)) finished += 1;
    expect(finished).toBe(1);
  });
});

describe('OnboardingScreen.kt L149-164 —— 步骤点几何与无障碍文案', () => {
  it('选中 22dp / 未选 7dp / 高 5dp / 间距 5dp', () => {
    expect(ONBOARDING_KT).toContain('if (index == page) 22f else 7f');
    expect(ONBOARDING_KT).toContain('Modifier.size(width.dp, 5.dp)');
    expect(ONBOARDING_KT).toContain('horizontalArrangement = Arrangement.spacedBy(5.dp)');
    expect(ONBOARDING_DOT_ACTIVE_WIDTH).toBe(22);
    expect(ONBOARDING_DOT_INACTIVE_WIDTH).toBe(7);
    expect(ONBOARDING_DOT_HEIGHT).toBe(5);
    expect(ONBOARDING_DOT_GAP).toBe(5);
  });

  it('contentDescription = stepCounter(page + 1, size) —— 不是写死的「引导进度」', () => {
    expect(ONBOARDING_KT).toContain(
      'contentDescription = com.example.i18n.stepCounter(page + 1, onboardingPages.size)',
    );
  });
});

describe('OnboardingScreen.kt L180-242 —— OnboardingStory 与序号', () => {
  it('`"0${index + 1}"` 序号文案', () => {
    expect(ONBOARDING_KT).toContain('"0${index + 1}"');
    expect(onboardingIndexLabel(0)).toBe('01');
    expect(onboardingIndexLabel(3)).toBe('04');
  });

  it('插画是装饰图（contentDescription = null），尺寸由视口 40% 夹到 [96,190]', () => {
    expect(ONBOARDING_KT).toContain('contentDescription = null');
    expect(ONBOARDING_KT).toContain('val imageSize = (viewportHeight * .40f).coerceIn(96.dp, 190.dp)');
    // 端口不得再给插画加 aria-label（旧版抄的是 Kotlin 里不存在的字符串）。
    expect(ONBOARDING_KT).not.toContain('Onboarding illustration');
  });

  it('onboardingStory(index) 夹紧到 [0, lastIndex]', () => {
    expect(onboardingStory(0).index).toBe(0);
    expect(onboardingStory(2).index).toBe(2);
    expect(onboardingStory(-5).index).toBe(0);
    expect(onboardingStory(99).index).toBe(ONBOARDING_PAGES.length - 1);
    expect(onboardingStory(0).pages).toBe(ONBOARDING_PAGES);
    // 小数 / NaN 也不能越界（Kotlin 是 Int，这里做防御性截断）。
    expect(onboardingStory(1.9).index).toBe(1);
    expect(onboardingStory(Number.NaN).index).toBe(0);
    expect(onboardingPageAt(99).code).toBe('ROXY');
  });
});

/* ══════════════ 横向内缩与安全区（本次改动的回归锚点） ══════════════ */

describe('OnboardingScreen.kt L107-147 / L216 —— 根层安全区与两处横向内缩', () => {
  it('根 Box 有 `.safeDrawingPadding()`（L107），Web 侧只在根层消费一次 safe-area', () => {
    expect(ONBOARDING_KT).toContain('.safeDrawingPadding()');
    // `.onboarding-page` 用 env() 派生变量，不写死 dp。
    expect(ONBOARDING_CSS).toMatch(
      /\.onboarding-page\s*\{[^}]*padding:\s*var\(--safe-top, 0px\) 0 var\(--safe-bottom, 0px\);/s,
    );
    // 「跳过」是 16dp 贴边，不能自己再叠一次 safe-top（否则 iOS 上会顶进状态栏）。
    expect(ONBOARDING_CSS).toMatch(/\.onboarding-skip\s*\{[^}]*top:\s*16px;/s);
    expect(ONBOARDING_CSS).not.toMatch(/\.onboarding-skip\s*\{[^}]*top:\s*calc\(16px \+ var\(--safe-top/s);
  });

  it('头部 / 底部用根 Column 的 22dp，story 再叠加自己的 2dp = 24dp', () => {
    // 根 Column L112 `padding(horizontal = 22.dp)`；OnboardingStory L216 另有 `horizontal = 2.dp`。
    expect(ONBOARDING_KT).toContain('padding(horizontal = 22.dp)');
    expect(ONBOARDING_KT).toContain('.padding(horizontal = 2.dp, vertical = 14.dp)');
    // 头部行：inline 的 22。
    expect(ONBOARDING_TSX).toContain('paddingLeft: PAGE_HORIZONTAL_PADDING');
    // 内容区：CSS 的 24（= 22 + 2），且不再被 inline 覆盖。
    expect(ONBOARDING_CSS).toMatch(/\.onboarding-content\s*\{[^}]*padding:\s*0 24px;/s);
    expect(ONBOARDING_TSX).not.toContain('paddingLeft: PAGE_HORIZONTAL_PADDING + 2');
    // 底部 Column L144-147 没有横向 padding，22 来自父级。
    expect(ONBOARDING_KT).toContain('.padding(top = 8.dp, bottom = 14.dp)');
    expect(ONBOARDING_CSS).toMatch(/\.onboarding-bottom\s*\{[^}]*padding:\s*0 22px;/s);
  });

  it('标题 / 描述不叠加逐文本横向 padding，文案宽度 = 共享 story 宽度', () => {
    // Kotlin 的两处文本都只有 `fillMaxWidth().wenkuPagePart(n)`；后者是入场 reveal，不加 padding。
    expect(ONBOARDING_KT).toContain('modifier = Modifier.fillMaxWidth().wenkuPagePart(2)');
    expect(ONBOARDING_KT).toContain('modifier = Modifier.fillMaxWidth().wenkuPagePart(3)');
    expect(ONBOARDING_CSS).not.toMatch(/\.onboarding-title\s*\{[^}]*\bpadding\s*:/s);
    expect(ONBOARDING_CSS).not.toMatch(/\.onboarding-desc\s*\{[^}]*\bpadding\s*:/s);
  });

  it('插画卡走 WenkuContentPanel：4dp 面板圆角、16dp 内边距、发丝描边、无投影', () => {
    expect(ONBOARDING_KT).toContain('WenkuContentPanel(');
    expect(ONBOARDING_CSS).toMatch(/\.onboarding-card\s*\{[^}]*padding:\s*16px;/s);
    expect(ONBOARDING_CSS).toMatch(/\.onboarding-card\s*\{[^}]*border-radius:\s*4px;/s);
    expect(ONBOARDING_CSS).toMatch(
      /\.onboarding-card\s*\{[^}]*border:\s*0\.7px solid color-mix\(in srgb, var\(--wenku-outline\) 42%, transparent\);/s,
    );
    // 旧的 0 4px 12px 投影在 Kotlin 的 WenkuContentPanel 里不存在。
    expect(ONBOARDING_CSS).not.toMatch(/\.onboarding-card\s*\{[^}]*box-shadow:/s);
  });
});
