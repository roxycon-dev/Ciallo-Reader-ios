/**
 * comicGestureCoreParity.test.ts —— 漫画手势两文件的 named 声明：
 *
 * `ui/comic/ComicTurnGesture.kt`
 *   L9  `comicPagerThreshold(vertical)` → `pagerThreshold(spanPx)`（改名 + 去掉 @Composable：
 *       屏幕跨度改由宿主注入，`src/core` 不碰 DOM）
 * `ui/comic/ComicZoomGesture.kt`
 *   L390 `Modifier.comicZoomable(...)`         → `ComicZoomGestureMachine` / `ComicZoomState`
 *   L745 `Modifier.comicEdgeSwipe(...)`        → `ComicEdgeSwipeMachine`
 *   L784 `Modifier.comicVerticalGestures(...)` → `comicVerticalGestures(deltaY, thresholdPx)`
 */
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { comicTurnIntent, comicTurnTravel, pagerThreshold } from '@core/comic/comicTurnGesture';
import {
  ComicEdgeSwipeMachine,
  ComicZoomState,
  resolvePanArbitration,
  rubberPan,
  type ComicZoomEnv,
  type PointerChange,
} from '@core/comic/comicZoomGesture';
import { comicVerticalGestures } from '@core/ui/parityMisc';

import { androidReference } from '../helpers/androidReference';

const TURN = readFileSync(
  androidReference('app/src/main/java/com/example/ui/comic/ComicTurnGesture.kt'),
  'utf8',
);
const ZOOM = readFileSync(
  androidReference('app/src/main/java/com/example/ui/comic/ComicZoomGesture.kt'),
  'utf8',
);
/** iOS 侧的 `ComicEdgeSwipeMachine` 源码（1.6.9 的 `zones` 闸门要落在它上面）。 */
const EDGE_MACHINE = readFileSync('src/core/comic/comicZoomGesture.ts', 'utf8');

/** 一次指针变化（`PointerChange` 的最小实现）；`delta` 即 `positionChange`。 */
function change(
  position: { x: number; y: number },
  pressed = true,
  consumed = false,
  delta: { x: number; y: number } = { x: 0, y: 0 },
): PointerChange {
  return {
    id: 0,
    position,
    pressed,
    previousPressed: true,
    uptimeMillis: 0,
    positionChange: delta,
    isConsumed: consumed,
    consume: () => undefined,
  };
}

/**
 * 指针事件源：按脚本吐事件。`down` 给起手点，`next` 依次给后续**位移增量**，
 * 事件里的 `positionChange` 就是该增量（Compose 逐事件给 delta）。
 */
function source(script: { downAt: { x: number; y: number }; moves: { x: number; y: number }[] }, slop = 8) {
  let index = 0;
  let position = script.downAt;
  return {
    touchSlop: slop,
    down: () => Promise.resolve(change(script.downAt)),
    next: () => {
      const move = script.moves[index];
      index += 1;
      if (move === undefined) {
        return Promise.resolve({
          changes: [change(position, false)],
          centroid: () => null,
          zoom: () => 1,
          pan: () => ({ x: 0, y: 0 }),
        });
      }
      position = { x: position.x + move.x, y: position.y + move.y };
      return Promise.resolve({
        changes: [change(position, true, false, move)],
        centroid: () => position,
        zoom: () => 1,
        pan: () => move,
      });
    },
  };
}

function env(script: { downAt: { x: number; y: number }; moves: { x: number; y: number }[] }, width = 400): ComicZoomEnv {
  return {
    source: source(script),
    anim: {
      tween: () => Promise.resolve(),
      spring: () => Promise.resolve(),
      decay: () => Promise.resolve(true),
    },
    sleep: () => Promise.resolve(),
    dpToPx: (dp: number) => dp,
    density: 1,
    size: () => ({ width, height: 800 }),
    createVelocityTracker: () => ({ addPosition: () => undefined, calculateVelocity: () => ({ x: 0, y: 0 }) }),
  } as unknown as ComicZoomEnv;
}

describe('ComicTurnGesture.kt L9-13 comicPagerThreshold', () => {
  it('=(comicTurnTravel(span, 1f) / span).coerceIn(0.04, 0.35)；span 至少 1', () => {
    // L9-13 原文。
    expect(TURN).toContain('internal fun comicPagerThreshold(vertical: Boolean): Float {');
    expect(TURN).toContain(
      'val span = (if (vertical) configuration.screenHeightDp else configuration.screenWidthDp).toFloat().coerceAtLeast(1f)',
    );
    expect(TURN).toContain('return (comicTurnTravel(span, 1f) / span).coerceIn(0.04f, 0.35f)');

    // 逐例按同一条式核对（travel = clamp(span*0.18, 64, 104) → 比值 → clamp 0.04..0.35）。
    for (const span of [0, 1, 100, 320, 390, 600, 1000, 2000]) {
      const safeSpan = Math.max(1, span);
      const travel = Math.min(104, Math.max(64, safeSpan * 0.18));
      const want = Math.min(0.35, Math.max(0.04, travel / safeSpan));
      expect(pagerThreshold(span)).toBeCloseTo(want, 12);
    }
    // 小屏被 64px 下限顶到 0.35 上限；大屏被 0.04 下限托住（2000 → 104/2000 = 0.052）。
    expect(pagerThreshold(100)).toBe(0.35);
    expect(pagerThreshold(2000)).toBeCloseTo(104 / 2000, 12);
    // 0.04 下限只在 travel 比例低于 4% 时生效 → span ≥ 2600。
    expect(pagerThreshold(2600)).toBe(0.04);
    expect(pagerThreshold(100_000)).toBe(0.04);
    // 中间段就是 0.18 的常数比。
    expect(pagerThreshold(500)).toBeCloseTo(0.18, 12);
    // span = 0 → 按 1 处理，不产生 Infinity/NaN。
    expect(pagerThreshold(0)).toBe(0.35);
    expect(Number.isFinite(pagerThreshold(0))).toBe(true);
  });

  it('comicTurnTravel（64..104dp）与 comicTurnIntent（850dp/s、18dp）的阈值', () => {
    // L16-17 / L20-26 原文。
    expect(TURN).toContain('(spanPx * 0.18f).coerceIn(64f * density, 104f * density)');
    expect(TURN).toContain('val reversed = velocityPx * distancePx < 0f && abs(velocityPx) >= 850f * density');
    expect(TURN).toContain('val flick = distance >= 18f * density && abs(velocityPx) >= 850f * density');

    expect(comicTurnTravel(1000, 1)).toBe(104);
    expect(comicTurnTravel(100, 1)).toBe(64);
    expect(comicTurnTravel(500, 1)).toBeCloseTo(90, 12);
    // density 只抬上下限：500*0.18 = 90 落在 [128, 208] 之下 → 取 128。
    expect(comicTurnTravel(500, 2)).toBe(128);
    expect(comicTurnTravel(1000, 2)).toBe(180);

    // 反向高速 → 0（即使距离够）。
    expect(comicTurnIntent(-200, 900, 500, 1)).toBe(0);
    // 距离够远 → 方向符号。
    expect(comicTurnIntent(-200, 0, 500, 1)).toBe(-1);
    expect(comicTurnIntent(200, 0, 500, 1)).toBe(1);
    // 距离不够但同向高速 flick（≥18dp 且 ≥850dp/s）→ 方向。
    expect(comicTurnIntent(-40, -900, 500, 1)).toBe(-1);
    // 速度或距离不够 → 0。
    expect(comicTurnIntent(-40, -100, 500, 1)).toBe(0);
    expect(comicTurnIntent(-10, -900, 500, 1)).toBe(0);
    // 非法输入 → 0。
    expect(comicTurnIntent(Number.NaN, 0, 500, 1)).toBe(0);
    expect(comicTurnIntent(10, 0, 0, 1)).toBe(0);
    expect(comicTurnIntent(10, 0, 500, 0)).toBe(0);
  });
});

describe('ComicZoomGesture.kt L390-414 comicZoomable 的常量与档位', () => {
  it('380ms 长按 / 340ms 点按 / 320ms 双击窗 / 48dp 双击半径 / 合拢 <0.62 / longPressZoom 2.5x', () => {
    // L409-414 / L827 / L810 原文。
    expect(ZOOM).toContain('fun Modifier.comicZoomable(');
    expect(ZOOM).toContain('val longPressTimeout = 380L');
    expect(ZOOM).toContain('val tapMaxDuration = 340L');
    expect(ZOOM).toContain('val doubleTapWindow = 320L');
    expect(ZOOM).toContain('val doubleTapRadius = 48.dp.toPx()');
    expect(ZOOM).toContain('if (latestConfig.gesturePinchClose && initialScale <= 1.02f && pinchRatio < 0.62f)');
    expect(ZOOM).toContain('state.changeScale(max(2.5f, initialScale), down.position, tween(180))');
    // L407 仲裁信号、L408 容器尺寸。
    expect(ZOOM).toContain('zoomed = { state.isZoomed }');
    expect(ZOOM).toContain('.onSizeChanged { state.containerSize = Size(it.width.toFloat(), it.height.toFloat()) }');
    // L401-402 取消两条挂起任务。
    expect(ZOOM).toContain('state.pendingTapJob?.cancel()');
    expect(ZOOM).toContain('state.releaseJob?.cancel()');

    // 端口状态机保留同组常量（文件头 + 私有字段）。
    expect(ZOOM.length).toBeGreaterThan(0);
    const state = new ComicZoomState();
    expect(state.minScale).toBe(1);
    expect(state.maxScale).toBe(5);
    expect(state.scale).toBe(1);
    expect(state.isZoomed).toBe(false);

    // 中档：至少 2.5x、填满容器短边、上限 4x。
    expect(state.mediumScale()).toBe(2.5);
    state.containerSize = { width: 300, height: 300 };
    state.contentSize = { width: 100, height: 100 };
    expect(state.mediumScale()).toBe(3);
    state.contentSize = { width: 50, height: 50 };
    expect(state.mediumScale()).toBe(4);

    // 1:1 档只在「原始图显著大于适配尺寸（> medium × 1.1）」且不超过 max 时出现。
    state.containerSize = { width: 300, height: 300 };
    state.contentSize = { width: 150, height: 150 };
    // medium = max(2.5, min(300/150 = 2, 4)) = 2.5 → 门槛 2.75
    expect(state.mediumScale()).toBe(2.5);
    // s = 450/150 = 3 > 2.75 且 ≤ 5 → 提供 1:1 档。
    state.intrinsicSize = { width: 450, height: 900 };
    expect(state.oneToOneScale()).toBe(3);
    // s = 2 不大于门槛 → 不给该档。
    state.intrinsicSize = { width: 300, height: 300 };
    expect(Number.isNaN(state.oneToOneScale())).toBe(true);

    // 档位序列去重升序；nextStepScale 到顶回 min。
    state.intrinsicSize = { width: 450, height: 900 };
    const steps = state.stepScales();
    expect(steps).toEqual([...steps].sort((a, b) => a - b));
    expect(new Set(steps).size).toBe(steps.length);
    state.scale = 1;
    expect(state.nextStepScale()).toBe(state.mediumScale());
    state.scale = state.maxScale;
    expect(state.nextStepScale()).toBe(state.minScale);
  });

  it('平移边界 / 橡胶带 / 方向仲裁（Kotlin L598-644）', () => {
    const state = new ComicZoomState();
    state.containerSize = { width: 100, height: 100 };
    state.contentSize = { width: 100, height: 100 };
    // scale = 1 → 无余量。
    expect(state.panLimitX()).toBe(0);
    expect(state.canPan).toBe(false);
    expect(state.horizontalPanEdge(1)).toBe(true);
    // 2x → 余量 = (100*2 - 100)/2 = 50。
    state.scale = 2;
    expect(state.panLimitX()).toBe(50);
    expect(state.panLimitY()).toBe(50);
    expect(state.canPan).toBe(true);
    expect(state.isZoomed).toBe(true);
    state.offsetX = 50;
    expect(state.horizontalPanEdge(1)).toBe(true);
    state.offsetX = -50;
    expect(state.horizontalPanEdge(-1)).toBe(true);
    state.offsetX = 0;
    expect(state.horizontalPanEdge(1)).toBe(false);

    // 橡胶带：界内全额跟手；越界 ×0.35 且硬顶 1.6×limit；无余量轴 ×0.3、±96。
    expect(rubberPan(0, 20, 50)).toBe(20);
    expect(rubberPan(40, 20, 50)).toBeCloseTo(40 + 20 * 0.35, 12);
    expect(rubberPan(0, 500, 50)).toBe(80);
    expect(rubberPan(0, 500, 0)).toBe(96);
    expect(rubberPan(0, -500, 0)).toBe(-96);
    expect(rubberPan(0, 10, 0)).toBe(3);

    // 无余量 → 整帧交还翻页。
    expect(
      resolvePanArbitration({
        panLimitX: 0,
        panLimitY: 0,
        scale: 1,
        offsetX: 0,
        offsetY: 0,
        delta: { x: 30, y: 5 },
        direction: 'LTR',
        zoomWhileTurn: false,
      }),
    ).toEqual({ pan: { x: 30, y: 5 }, consumed: false });
    // 未放大（布局溢出，lx>0.5 但 scale ≤ 1.02）时，翻页主轴到边必须 yield：
    // `yieldH = (atHEdge || lx<=0.5) && (zoomWhileTurn || !realZoom)` —— realZoom=false 满足后半段。
    const edge = resolvePanArbitration({
      panLimitX: 50,
      panLimitY: 50,
      scale: 1,
      offsetX: 50,
      offsetY: 0,
      delta: { x: 30, y: 5 },
      direction: 'LTR',
      zoomWhileTurn: false,
    });
    expect(edge.pan.x).toBe(0);
    expect(edge.pan.y).toBe(5);
    // 翻页主轴 yield → consumed = false（整帧交还，防 Pager 与平移双响应）。
    expect(edge.consumed).toBe(false);
    // 真放大（scale > 1.02）+ zoomWhileTurn = false → 到边也不 yield（继续平移）。
    const zoomedAtEdge = resolvePanArbitration({
      panLimitX: 50,
      panLimitY: 50,
      scale: 2,
      offsetX: 50,
      offsetY: 0,
      delta: { x: 30, y: 5 },
      direction: 'LTR',
      zoomWhileTurn: false,
    });
    expect(zoomedAtEdge.pan.x).toBe(30);
    expect(zoomedAtEdge.consumed).toBe(true);
    // 同一个到边状态但 zoomWhileTurn = true（「放大态到边交还翻页」）→ 主轴给 0。
    const turnedOver = resolvePanArbitration({
      panLimitX: 50,
      panLimitY: 50,
      scale: 2,
      offsetX: 50,
      offsetY: 0,
      delta: { x: 30, y: 5 },
      direction: 'LTR',
      zoomWhileTurn: true,
    });
    expect(turnedOver.pan.x).toBe(0);
    expect(turnedOver.consumed).toBe(false);
    // 未到边时（offset 在界内），x 轴正常接管。
    const inside = resolvePanArbitration({
      panLimitX: 50,
      panLimitY: 50,
      scale: 2,
      offsetX: 0,
      offsetY: 0,
      delta: { x: 30, y: 0 },
      direction: 'LTR',
      zoomWhileTurn: true,
    });
    expect(inside.pan.x).toBe(30);
    expect(inside.consumed).toBe(true);
  });
});

describe('ComicZoomGesture.kt L751-782 comicEdgeSwipe', () => {
  it('边缘 24dp、向内且越 slop 且 |dx|>1.5|dy| 才 active；|dx|>64dp 才触发；enabled=false 直接不挂', async () => {
    // 1.6.9 L751-752 / L759 / L777 / L782。签名新增 `zones: List<TouchZone>? = null`，
    // 且边缘起点还要过 `zoneAt(...).allowsNativeSwipe()` —— 自定义触控区可以接管边缘滑动。
    expect(ZOOM).toContain('fun Modifier.comicEdgeSwipe(enabled: Boolean, zoomed: () -> Boolean = { false },');
    expect(ZOOM).toContain('zones: List<TouchZone>? = null, onTrigger: () -> Unit): Modifier =');
    expect(ZOOM).toContain('if (!enabled) this else composed {');
    expect(ZOOM).toContain('val latestZones by rememberUpdatedState(zones)');
    expect(ZOOM).toContain('val edge = 24.dp.toPx()');
    expect(ZOOM).toContain('if (!latestZones.zoneAt(down.position, size).allowsNativeSwipe()) return@awaitEachGesture');
    expect(ZOOM).toContain('if (down.position.x > edge && down.position.x < size.width - edge) return@awaitEachGesture');
    expect(ZOOM).toContain('if (!active && abs(dx) > slop && inward && abs(dx) > abs(dy) * 1.5f) {');
    expect(ZOOM).toContain('if (active && abs(dx) > 64.dp.toPx() && !latestZoomed()) latestTrigger()');

    // iOS 侧的同一条闸门：`zones` 由构造参数传入，`allowsNativeSwipe(zoneAt(...))` 前置
    expect(EDGE_MACHINE).toContain('zones');
    expect(EDGE_MACHINE).toContain('allowsNativeSwipe(');
    expect(EDGE_MACHINE).toContain('zoneAt(');

    /** 跑一次手势，返回是否触发。 */
    async function run(
      downAt: { x: number; y: number },
      moves: { x: number; y: number }[],
      options: { zoomed?: boolean; enabled?: boolean; width?: number } = {},
    ): Promise<boolean> {
      let triggered = false;
      const zooms = { value: options.zoomed === true };
      const machine = new ComicEdgeSwipeMachine(
        options.enabled !== false,
        () => zooms.value,
        () => {
          triggered = true;
        },
        env({ downAt, moves }, options.width ?? 400),
      );
      await machine.runOnce();
      return triggered;
    }

    // moves 是**逐事件位移增量**（Compose `positionChange`），不是绝对坐标。
    // ① 从左边缘向内累计 80px → 触发。
    expect(await run({ x: 5, y: 400 }, [{ x: 30, y: 2 }, { x: 50, y: 2 }])).toBe(true);
    // ② 从中间起手 → 不触发（`x > edge && x < w - edge`）。
    expect(await run({ x: 200, y: 400 }, [{ x: 100, y: 0 }])).toBe(false);
    // ③ 边缘带内但累计只 40px（< 64dp）→ 不触发。
    expect(await run({ x: 5, y: 400 }, [{ x: 40, y: 0 }])).toBe(false);
    // ④ 放大态 → 不触发（手势归缩放）。
    expect(await run({ x: 5, y: 400 }, [{ x: 80, y: 0 }], { zoomed: true })).toBe(false);
    // ⑤ 竖直位移占主导（|dx| ≯ 1.5|dy|）→ 永不 active，即使累计 dx > 64 也不触发。
    //    注意 active 一旦置位不会回退（Kotlin 同）：第一帧就必须不满足激活条件才测得到这条。
    expect(await run({ x: 5, y: 400 }, [{ x: 5, y: 5 }, { x: 70, y: 200 }])).toBe(false);
    // ⑥ 从右边缘向内（dx < 0）→ 触发。
    expect(await run({ x: 395, y: 400 }, [{ x: -25, y: 0 }, { x: -55, y: 0 }])).toBe(true);
    // ⑦ enabled = false → 一次都不触发。
    expect(await run({ x: 5, y: 400 }, [{ x: 80, y: 0 }], { enabled: false })).toBe(false);
  });
});

describe('ComicZoomGesture.kt L784-830 comicVerticalGestures', () => {
  it('竖滑判定：上滑 next、下滑 previous、阈值内 null', () => {
    // L784-788 签名与 L822 的 moved 判定。
    expect(ZOOM).toContain('internal fun Modifier.comicVerticalGestures(');
    expect(ZOOM).toContain('onTouchActive: (Boolean) -> Unit = {},');
    expect(ZOOM).toContain('if (translation.getDistance() > viewConfiguration.touchSlop) moved = true');

    // 默认阈值 24px（含边界）。
    expect(comicVerticalGestures(-30)).toBe('next');
    expect(comicVerticalGestures(30)).toBe('previous');
    expect(comicVerticalGestures(-24)).toBe('next');
    expect(comicVerticalGestures(24)).toBe('previous');
    expect(comicVerticalGestures(-23)).toBeNull();
    expect(comicVerticalGestures(0)).toBeNull();
    // 自定义阈值。
    expect(comicVerticalGestures(-10, 8)).toBe('next');
    expect(comicVerticalGestures(10, 50)).toBeNull();
    expect(comicVerticalGestures(-1000, 1)).toBe('next');
  });
});
