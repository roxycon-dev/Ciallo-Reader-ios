/**
 *wenkuFiveComponentsWiring.test.ts —— 书阁 5 组件「有实现但零调用」缺口的防回归锁。
 *
 * 背景（2026-11-25）
 * ────────────────
 * `WenkuAnchors` / `WenkuCoverSnapshots` / `WenkuFlightBridge` / `WenkuPageEntrance` /
 * `WenkuTextMotion` 五个文件的 React 层早已存在，但 `src/**` 里**零调用方** ——
 * 这与 E58（漫画 Sheets 层 port 有、caller 无）是同一种病。本文件锁两件事：
 *
 *  1. Kotlin 侧每个组件的真实调用点与实参在原文里（读 `androidReference()`）；
 *  2. iOS 侧真的有调用方，且调用点用了与 Kotlin 同形的实参。
 *
 * 只有「两边都读到」才算闭环；任何一侧被删都会红。
 */
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { androidReference } from '../helpers/androidReference';

const ROOT = path.resolve(import.meta.dirname, '../..');

function read(rel: string): string {
  return readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r/g, '');
}

function kt(rel: string): string {
  return readFileSync(androidReference(`app/src/main/java/com/example/${rel}`), 'utf8').replace(/\r/g, '');
}

/** 去掉注释行，避免「注释里提到符号」冒充调用（本项目已踩过 6 次）。 */
function codeOnly(source: string): string {
  return source
    .split('\n')
    .filter((line) => {
      const trimmed = line.trim();
      return !trimmed.startsWith('//') && !trimmed.startsWith('*') && !trimmed.startsWith('/*');
    })
    .join('\n');
}

describe('WenkuCountUp：HomeScreen.kt:2266-2274 的「今日已阅读 N 分钟」', () => {
  const KT = kt('ui/HomeScreen.kt');
  const PAGE = read('src/ui/pages/HomePage.tsx');

  it('Kotlin 原文用 WenkuCountUp(value = minutes.toFloat(), format = { v -> v.toInt().toString() })', () => {
    expect(KT).toContain('com.example.ui.wenku.WenkuCountUp(');
    expect(KT).toContain('value = minutes.toFloat(),');
    expect(KT).toContain('format = { v -> v.toInt().toString() }');
    // 三段拼接：tr("今日已阅读 ") + 数字 + " 分钟"
    expect(KT).toContain('text = tr("今日已阅读 ") + com.example.ui.wenku.WenkuCountUp(');
    expect(KT).toContain('+ " 分钟"');
  });

  it('iOS 侧真的渲染了 <WenkuCountUp>，且数字来自 todayReadMinutes', () => {
    const code = codeOnly(PAGE);
    expect(code).toContain('<WenkuCountUp');
    expect(code).toContain('value={todayReadMinutes(props.todayReadSeconds)}');
    // 两边都截断取整（Kotlin `v.toInt()` = 向零截断）
    expect(code).toContain('format={(v) => String(Math.trunc(v))}');
    // 不再用静态文本（那会把 340ms settle 滚动丢掉）
    expect(code).not.toContain('{todayReadTimeText(props.todayReadSeconds)}');
  });

  it('尾段「分钟」保持 Kotlin 的裸字符串（不进 i18n 词表）', () => {
    const code = codeOnly(PAGE);
    expect(code).toContain("{' 分钟'}");
    // 词表 key 数必须与 Strings.kt 严格相等，所以尾巴不能用 tr()
    expect(code).not.toContain("tr(' 分钟')");
  });
});

describe('WenkuMorphText：TransferScreen.kt:227 的阶段文案折变', () => {
  const KT = kt('transfer/TransferScreen.kt');
  const PAGE = read('src/ui/pages/DeviceTransferPage.tsx');

  it('Kotlin 原文：activeState.phase.label + morphOnChange = motion', () => {
    expect(KT).toContain('WenkuMorphText(');
    expect(KT).toContain('activeState.phase.label,');
    expect(KT).toContain('morphOnChange = motion');
    // `val motion = rememberWenkuAccessibility().decorativeMotion && LocalWenkuDecorativeMotion.current`
    expect(KT).toContain('val motion = rememberWenkuAccessibility().decorativeMotion');
  });

  it('iOS 侧状态行用 <WenkuMorphText> 包住阶段文案', () => {
    const code = codeOnly(PAGE);
    expect(code).toContain('<WenkuMorphText text={leaving ?');
    expect(code).toContain('tr(labels[state.phase])');
  });
});

describe('WenkuCoverSnapshot + WenkuFlightOverlay：封面飞行链', () => {
  const HOME_KT = kt('ui/HomeScreen.kt');
  const MAIN_KT = kt('MainActivity.kt');
  const HOME = read('src/ui/pages/HomePage.tsx');
  const APP = read('src/App.tsx');

  it('Kotlin：首页书卡登记贴图（HomeScreen.kt:1535）', () => {
    expect(HOME_KT).toContain('com.example.ui.wenku.WenkuCoverSnapshot(');
    expect(HOME_KT).toContain('key = book.id.toString(),');
  });

  it('Kotlin：点击起飞只对小说，几何读封面登记表（HomeScreen.kt:781-791）', () => {
    expect(HOME_KT).toContain('com.example.ui.wenku.WenkuFlightBridge.begin(');
    expect(HOME_KT).toContain('image = com.example.ui.wenku.WenkuCoverSnapshots.get(key),');
    expect(HOME_KT).toContain('radius = shelfCardRadius');
    // 漫画没有落点
    expect(HOME_KT).toContain('if (!tapped.isComic) {');
  });

  it('Kotlin：覆盖层挂在根层，紧跟 MascotOverlay（MainActivity.kt:2104）', () => {
    expect(MAIN_KT).toContain('com.example.ui.wenku.WenkuFlightOverlay(flightBookKey, Modifier.fillMaxSize())');
    expect(MAIN_KT).toContain('val flightBookKey = if (sharedEntry?.destination?.route == "reader")');
  });

  it('iOS：书卡挂了 <WenkuCoverSnapshot>，封面 <img> 有 ref 登记', () => {
    const code = codeOnly(HOME);
    expect(code).toContain('<WenkuCoverSnapshot coverKey={String(book.id)}');
    expect(code).toContain('registerCoverElement(book.id, element)');
    expect(code).toContain('function coverImageSource(bookId: number)');
  });

  it('iOS：onTapItem 里调 wenkuFlightBridge.begin，且漫画被挡掉', () => {
    const code = codeOnly(HOME);
    expect(code).toContain('wenkuFlightBridge.begin({');
    expect(code).toContain("if (tapped.contentType !== 'COMIC') {");
    expect(code).toContain('radiusPx: SHELF_CARD_RADIUS_PX,');
    // 贴图取自快照表，不在点击路径上解码
    expect(code).toContain('const snapshot = wenkuCoverSnapshots.get(key);');
  });

  it('iOS：App 根层挂 <WenkuFlightOverlay>，且 onFinished 接回 bridge', () => {
    const code = codeOnly(APP);
    expect(code).toContain('<WenkuFlightOverlay');
    expect(code).toContain('readerBookKey={flightBookKey}');
    // Kotlin `onFinished = { WenkuFlightBridge.finished(request) }` 的接线
    expect(code).toContain('onFinished={() => wenkuFlightBridge.finished(frame.request)}');
    // `readerBookKey` 只在 reader 路由取当前书
    expect(code).toContain("s.route === 'reader' && s.currentBookId !== null");
  });
});

describe('WenkuCoverFlight：渲染层消费 core 几何（不是死代码）', () => {
  const SRC = read('src/ui/components/wenku/WenkuCoverFlight.tsx');

  it('逐帧读 coverFlightFramePlan 的输出字段', () => {
    for (const field of ['plan.rect', 'plan.liftPx', 'plan.rollDegrees', 'plan.opacity', 'plan.scrimAlpha', 'plan.flightRadius', 'plan.meshPositions']) {
      expect(SRC, `渲染层应消费 ${field}`).toContain(field);
    }
  });

  it('时钟是线性的（缓动在 core 里，不能再叠一条 CSS 曲线）', () => {
    expect(SRC).toContain('coverFlightDurationMs(departing)');
    expect(SRC).toContain('requestAnimationFrame');
    // `key(request)` 语义：每个请求一个新实例
    expect(SRC).toContain('key={instanceKey}');
  });

  it('reduceMotion 时立刻完成（Kotlin L462-469 snapTo(1f) + finish）', () => {
    expect(SRC).toContain('if (reduceMotion)');
    expect(SRC).toContain('onFinished()');
  });
});

describe('WenkuPageEntrance：13 条 revealContent 路由', () => {
  const MAIN_KT = kt('MainActivity.kt');
  const HOSTS_KT = kt('ui/components/PullOutHosts.kt');
  const HOST = read('src/ui/shared/paperRouteHost.ts');
  const ENTRANCE = read('src/ui/components/wenku/WenkuPageEntrance.tsx');
  const APP = read('src/App.tsx');

  it('Kotlin：paperComposable(revealContent = true) 把内容包进 WenkuPageEntrance（PullOutHosts.kt:185）', () => {
    expect(HOSTS_KT).toContain('if (revealContent) com.example.ui.wenku.WenkuPageEntrance(transition) { content(entry) }');
    // MainActivity 的注册点
    expect(MAIN_KT).toContain('paperComposable("onboarding", navController, revealContent = true)');
    expect(MAIN_KT).toContain('paperComposable("god_ranking", navController, revealContent = true)');
  });

  it('iOS：路由表列出 revealContent 路由，带参路由用前缀判定', () => {
    expect(HOST).toContain('export const PAPER_REVEAL_ROUTES');
    expect(HOST).toContain('export function revealsPaperContent');
    expect(HOST).toContain("route.startsWith('librarySearch/')");
    expect(HOST).toContain("route.startsWith('comicChapters/')");
  });

  it('Kotlin WenkuContentClock 同时提供两条 CompositionLocal，iOS 也必须两条', () => {
    const MOTION_KT = kt('ui/wenku/WenkuMotion.kt');
    expect(MOTION_KT).toContain('LocalWenkuSequence provides progress,');
    expect(MOTION_KT).toContain('LocalWenkuSceneSequence provides progress,');
    // iOS 侧两条都提供
    expect(ENTRANCE).toContain('<LocalWenkuSequence.Provider value={clock}>');
    expect(ENTRANCE).toContain('<LocalWenkuSceneSequence.Provider value={clock}>');
  });

  it('iOS：App 用 revealsPaperContent 门控，未注册路由不进时钟', () => {
    const code = codeOnly(APP);
    expect(code).toContain('<WenkuPageEntrance routeKey={route} phase="Visible" enabled={revealsPaperContent(route)}>');
    // `enabled` 参与 animate 判据（PullOutHosts.kt:185 的注册期语义）
    expect(ENTRANCE).toContain('const animate = enabled && firstPresentation && a11y.decorativeMotion;');
  });
});

/**
 * 全仓扫描 `rememberWenkuAnchor` / `.wenkuAnchor(` 的调用点，排除 `WenkuAnchors.kt` 自身。
 *
 * 返回每个命中点的 `relative/path:line`，用于断言「Kotlin 侧真的没有调用方」。
 */
function anchorCallersOutsideDefinition(): string[] {
  const roots = [androidReference('app/src/main/java/com/example')];
  const hits: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (!entry.name.endsWith('.kt')) continue;
      if (entry.name === 'WenkuAnchors.kt') continue;
      const text = readFileSync(full, 'utf8');
      text.split('\n').forEach((line, index) => {
        const trimmed = line.trim();
        if (trimmed.startsWith('//') || trimmed.startsWith('*')) return;
        if (/rememberWenkuAnchor\(|\.wenkuAnchor\(/.test(trimmed)) {
          hits.push(`${path.relative(roots[0] ?? dir, full)}:${String(index + 1)}`);
        }
      });
    }
  };
  for (const root of roots) walk(root);
  return hits;
}

describe('WenkuAnchors：Kotlin 侧整文件零引用，iOS 保持导出即可', () => {
  it('Kotlin 全仓没有调用 rememberWenkuAnchor / wenkuAnchor', () => {
    const ANCHORS_KT = kt('ui/wenku/WenkuAnchors.kt');
    expect(ANCHORS_KT).toContain('fun rememberWenkuAnchor()');
    expect(ANCHORS_KT).toContain('fun Modifier.wenkuAnchor(onAnchor: (Rect) -> Unit)');
    //
    // 「无调用点」不能在本文件里用 not.toContain 断言 —— 该文件**就是**定义处
    // （`fun rememberWenkuAnchor()` 会让裸 `rememberWenkuAnchor()` 命中自己，
    //  本项目已踩过 6 次）。改为扫全仓，排除定义文件本身。
    expect(anchorCallersOutsideDefinition()).toEqual([]);
  });

  it('iOS 侧仍导出 useWenkuAnchor / wenkuAnchor（口径：定义 ⇄ 定义）', () => {
    const SRC = read('src/ui/components/wenku/WenkuAnchors.tsx');
    expect(SRC).toContain('export function useWenkuAnchor');
    expect(SRC).toContain('export function wenkuAnchor');
  });
});
