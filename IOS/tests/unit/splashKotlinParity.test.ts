/**
 * Kotlin → TS map
 * ──────────────
 * `ui/SplashScreen.kt` + `res/values/splash_quotes.xml` → `SplashPage.tsx` +
 * `@core/mascot/splashQuotes`。
 *
 * `tests/unit/splashQuotes.test.ts` 已经逐字钉住了 100 条金句本身；
 * 这份补的是题目点名的 **quote list & ordering** 的消费侧，以及上一轮全是
 * 编出来的**时序 / 减少动效 / 抽样时机**：
 *
 *  - 金句表顺序 = XML 顺序，页面渲染的那一条**必须**是表里的成员（不是随机编的句子）。
 *  - 时序：缩放 tween(500) / 淡入 tween(220) / 停留 delay(400) / 淡出 tween(180)
 *    —— 全部从 `SplashScreen.kt` 原文取数，再与 TS 常量比对。
 *  - `reduceMotion`：Kotlin snapTo(1f) + delay(400)，端口必须读到系统偏好。
 *  - 纯净模式：Kotlin 把整块画面包在 `if (!isPureMode)` 下，端口不得先闪一帧。
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { androidReference } from '../helpers/androidReference';
import { SPLASH_QUOTES } from '../../src/core/mascot/splashQuotes';
import {
  SPLASH_BACKGROUND,
  SPLASH_FADE_IN_MS,
  SPLASH_FADE_OUT_MS,
  SPLASH_HOLD_MS,
  SPLASH_REDUCED_HOLD_MS,
  SPLASH_SCALE_MS,
} from '../../src/ui/pages/SplashPage';

const SPLASH_KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/SplashScreen.kt'),
  'utf8',
);
const QUOTES_XML = readFileSync(
  androidReference('app/src/main/res/values/splash_quotes.xml'),
  'utf8',
);

/** XML 里的 `<item>` 顺序。 */
function xmlItems(): string[] {
  return [...QUOTES_XML.matchAll(/<item>([\s\S]*?)<\/item>/g)].map((m) => m[1] as string);
}

/**
 * 逐行状态机去注释（`settingsSurfaceParity.test.ts` 的同一写法）。
 * 不能用 `\/\*[\s\S]*?\*\/`：源码里有**嵌在字符串里的** `/*`，非贪婪会一路吃到
 * 后面的 `*\/`，把正文一起吞掉，负断言就会假绿。
 */
function stripComments(src: string): string {
  const out: string[] = [];
  let inBlock = false;
  for (const line of src.split('\n')) {
    let text = line;
    if (inBlock) {
      const end = text.indexOf('*/');
      if (end === -1) continue;
      text = text.slice(end + 2);
      inBlock = false;
    }
    const start = text.indexOf('/*');
    if (start !== -1 && !text.slice(0, start).includes("'")) {
      const end = text.indexOf('*/', start + 2);
      if (end === -1) {
        inBlock = true;
        text = text.slice(0, start);
      } else {
        text = text.slice(0, start) + text.slice(end + 2);
      }
    }
    const lineComment = text.indexOf('//');
    if (lineComment !== -1 && !text.slice(0, lineComment).includes("'")) {
      text = text.slice(0, lineComment);
    }
    out.push(text);
  }
  return out.join('\n');
}

describe('res/values/splash_quotes.xml —— 金句表与顺序', () => {
  it('XML 恰好 100 条，且 TS 表逐条同序', () => {
    const items = xmlItems();
    expect(items).toHaveLength(100);
    expect(SPLASH_QUOTES).toEqual(items);
  });

  it('顺序不是字典序也不是去重后的集合 —— 首尾是 XML 的第一条与最后一条', () => {
    const items = xmlItems();
    expect(SPLASH_QUOTES[0]).toBe(items[0]);
    expect(SPLASH_QUOTES[99]).toBe(items[99]);
    expect(SPLASH_QUOTES[0]).not.toBe(items[99]);
  });

  it('SplashScreen.kt 的读取点与 fallback 与端口一致（L57-61）', () => {
    expect(SPLASH_KT).toContain(
      'val array = context.resources.getStringArray(R.array.splash_quotes)',
    );
    expect(SPLASH_KT).toContain(
      'arrayOf("如果不战斗，就无法获胜！ ——《进击的巨人》")',
    );
    expect(SPLASH_KT).toContain('val randomQuote = remember(splashQuotes) { splashQuotes.random() }');
    // fallback 就是 XML 的第一条。
    expect(xmlItems()[0]).toBe('如果不战斗，就无法获胜！ ——《进击的巨人》');
  });
});

describe('SplashScreen.kt —— 时序（上一轮端口写的是 800/400/900/350）', () => {
  it('缩放 tween(500)', () => {
    expect(SPLASH_KT).toContain('animationSpec = tween(durationMillis = 500)');
    expect(SPLASH_SCALE_MS).toBe(500);
  });

  it('淡入 tween(220) / 停留 delay(400) / 淡出 tween(180)', () => {
    expect(SPLASH_KT).toContain('animationSpec = tween(durationMillis = 220)');
    expect(SPLASH_KT).toContain('delay(400)');
    expect(SPLASH_KT).toContain('animationSpec = tween(durationMillis = 180)');
    expect(SPLASH_FADE_IN_MS).toBe(220);
    expect(SPLASH_HOLD_MS).toBe(400);
    expect(SPLASH_FADE_OUT_MS).toBe(180);
  });

  it('reduceMotion 分支只 delay(400)（L120-124）', () => {
    const reduceBlock = SPLASH_KT.slice(
      SPLASH_KT.indexOf('if (reduceMotion) {', SPLASH_KT.indexOf('LaunchedEffect(isPureMode, reduceMotion)')),
      SPLASH_KT.indexOf('safeOnSplashFinished()', SPLASH_KT.indexOf('alpha.snapTo(1f)')),
    );
    expect(reduceBlock).toContain('alpha.snapTo(1f)');
    expect(reduceBlock).toContain('delay(400)');
    expect(SPLASH_REDUCED_HOLD_MS).toBe(400);
  });

  it('整段时长 = 220 + 400 + 180 = 800ms（旧端口是 1650ms）', () => {
    expect(SPLASH_FADE_IN_MS + SPLASH_HOLD_MS + SPLASH_FADE_OUT_MS).toBe(800);
  });

  it('背景色 Color(0xFF0F141C)（L149）', () => {
    expect(SPLASH_KT).toContain('background(Color(0xFF0F141C))');
    expect(SPLASH_BACKGROUND).toBe('#0F141C');
  });
});

describe('SplashScreen.kt —— 减少动效 / 纯净模式 / 抽样时机', () => {
  it('读取系统「减少动态效果」并 snap 到终态（L54-56 / L97-101 / L120-121）', () => {
    expect(SPLASH_KT).toContain('val reduceMotion = rememberWenkuAccessibility().reduceMotion');
    expect(SPLASH_KT).toContain('val scale = remember { Animatable(if (reduceMotion) 1f else 1.05f) }');
    expect(SPLASH_KT).toContain('val alpha = remember { Animatable(if (reduceMotion) 1f else 0f) }');
    expect(SPLASH_KT).toContain('scale.snapTo(1f)');

    const tsx = readFileSync(
      androidReference('../IOS/src/ui/pages/SplashPage.tsx'),
      'utf8',
    );
    expect(tsx).toContain('useWenkuReducedMotion()');
    expect(tsx).toContain('const shownScale = reduceMotion ? 1 : scale;');
    expect(tsx).toContain('const shownAlpha = reduceMotion ? 1 : alpha;');
  });

  it('金句 / 海报主题在每次进入开屏时抽样一次（remember），不是模块加载时', () => {
    expect(SPLASH_KT).toContain('val randomQuote = remember(splashQuotes) { splashQuotes.random() }');
    expect(SPLASH_KT).toContain('val defaultPosterStyle = remember { (0..2).random() }');
    const tsx = readFileSync(androidReference('../IOS/src/ui/pages/SplashPage.tsx'), 'utf8');
    expect(tsx).toContain('useState<string>(() => randomSplashQuote(Math.random))');
    expect(tsx).toContain('useState<number>(() => randomPosterStyle(Math.random))');
    // 模块级抽样（旧实现）不得回来 —— 负断言只看代码，注释里提到旧变量名不算。
    const code = stripComments(tsx);
    expect(code).not.toContain('RANDOM_QUOTE');
    expect(code).not.toContain('POSTER_STYLE');
    // 也不许在渲染体里裸调随机（每次重渲染都会重抽 ⇒ 淡入时金句闪烁）。
    const renderBody = code.slice(code.lastIndexOf('export function SplashPage'));
    expect(renderBody).not.toMatch(/randomSplashQuote\(Math\.random\)(?!\))/);
  });

  it('纯净模式下列不渲染海报 / LOGO / 金句 / 「点击跳过」（Kotlin `if (!isPureMode)`）', () => {
    expect(SPLASH_KT).toContain('if (!isPureMode) {');
    const tsx = readFileSync(androidReference('../IOS/src/ui/pages/SplashPage.tsx'), 'utf8');
    // 海报区与底部区都受 splashPureMode 控制。
    expect(tsx).toContain('splashPureMode ? null : showCustomPoster ? (');
    expect(tsx).toContain('{splashPureMode ? null : (');
  });

  it('底部 LOGO 168dp 带缩放、卡内 LOGO 144dp 不缩放（L200-210 / L316-321）', () => {
    expect(SPLASH_KT).toContain('.width(168.dp)');
    expect(SPLASH_KT).toContain('.width(144.dp)');
    const tsx = readFileSync(androidReference('../IOS/src/ui/pages/SplashPage.tsx'), 'utf8');
    expect(tsx).toContain('<BottomLogo scale={shownScale} />');
    expect(tsx).toContain('<InCardLogo />');
  });
});
