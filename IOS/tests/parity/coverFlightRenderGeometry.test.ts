/**
 * coverFlightRenderGeometry.test.ts —— 渲染层（`WenkuCoverFlight.tsx`）与 Kotlin
 * `WenkuCoverFlight.kt:504 / 648-788` 的几何契约逐项对拍。
 *
 * 三个**真实缺陷**（本轮修掉，测试逐条钉住）：
 *
 * ① `silhouetteBounds`
 *    Kotlin L504 传的是 `from.bounds`（= `WenkuCoverFlight` 的 `source.bounds`）。
 *    `WenkuFlightOverlay`（`WenkuFlightBridge.kt:181-193`）构造它时用的表达式是
 *    `fitWenkuCover(shelfBounds, coverSize)` —— **已按贴图比例内缩**的矩形。
 *    渲染层此前传 `frame.request.returnBounds ?? frame.source`：`returnBounds` 非空
 *    （3D 书架起飞、ShelfSearch 的平面卡片）时给的是**未内缩**的书架落点，
 *    于是 `wenkuCoverSilhouette` 的唇边（`bounds.bottom + 28dp`）比 Android 宽一圈、偏下。
 *
 * ② 旋转轴
 *    Kotlin L739-741 是 `canvas.translate(中心) → canvas.rotate(rollDegrees) → translate(半宽半高)`。
 *    `android.graphics.Canvas.rotate(float)` 只吃一个角度 = **平面内（Z 轴）旋转**。
 *    渲染层此前写 `rotateX(...)`（绕水平轴俯仰，配 `perspective` 会变成「纸朝后倒下」）。
 *    网格的深度形变是各向同性 `scale`（`WenkuPaperMesh.fill` 只改 scale 不改方向），
 *    所以 `rotateZ` + `scale(meshScale)` 才是等价物。
 *
 * ③ `transform-origin`
 *    旋转/缩放绕**矩形中心**（Kotlin 先平移到中心），必须 `50% 50%`。
 *
 * 另外两条是**行为契约**（不是 CSS）：
 * ④ 视口判据是 `Rect` 四边界（Kotlin L163 `viewport != bounds`），不是宽高；
 * ⑤ `reduceMotion` 时**组合期**就不进绘制分支（Kotlin L168/L172 两道提前 return）。
 */
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { coverFlightFramePlan, heroClock, paperMeshPositions, rectHeight, rectWidth } from '@core/wenku/flight';
import { coverFlightCss } from '@ui/components/wenku/WenkuCoverFlight';

import { androidReference } from '../helpers/androidReference';

const kt = (relative: string): string =>
  readFileSync(androidReference(`app/src/main/java/com/example/${relative}`), 'utf8');

const COVER_KT = kt('ui/wenku/WenkuCoverFlight.kt');
const BRIDGE_KT = kt('ui/wenku/WenkuFlightBridge.kt');
const FLIGHT_TS = readFileSync('src/core/wenku/flight.ts', 'utf8');
const COVER_TSX = readFileSync('src/ui/components/wenku/WenkuCoverFlight.tsx', 'utf8');
const BRIDGE_TSX = readFileSync('src/ui/components/wenku/WenkuFlightBridge.tsx', 'utf8');

describe('Kotlin 原文锚点（读 Kotlin() 取得，不靠注释）', () => {
  it('L504 `silhouetteBounds = from.bounds`', () => {
    expect(COVER_KT).toContain('silhouetteBounds = from.bounds,');
  });

  it('L478-481 `begin`/`end` 随 departing 交换、`cornerRadiusPx` 取 `from`', () => {
    expect(COVER_KT).toContain('val begin = if (departing) from.bounds else to.bounds');
    expect(COVER_KT).toContain('val end = if (departing) to.bounds else from.bounds');
    expect(COVER_KT).toContain('val cornerRadiusPx = with(LocalDensity.current) { from.cornerRadius.toPx() }');
  });

  it('L739-741 画布变换是 translate → rotate → translate（单角度 = Z 轴）', () => {
    expect(COVER_KT).toContain(
      'canvas.translate(rect.left + rect.width * .5f, rect.top + rect.height * .5f - liftPx)',
    );
    expect(COVER_KT).toContain('canvas.rotate(rollDegrees)');
    expect(COVER_KT).toContain('canvas.translate(-rect.width * .5f, -rect.height * .5f)');
    // 单参数 rotate：不是 rotateX / 不是 any-axis rotate
    expect(COVER_KT).not.toContain('canvas.rotate(rollDegrees,');
  });

  it('L398-404 网格逐顶点只改各向同性 scale（没有单独的 x/y 方向偏移）', () => {
    expect(COVER_KT).toContain(
      'positions[index] = width * (.5f + (u - .5f) * scale)',
    );
    expect(COVER_KT).toContain(
      'positions[index + 1] = height * (.5f + (v - .5f) * scale)',
    );
  });

  it('L163 视口判据是整块 Rect 不等（含 left/top），不是宽高', () => {
    expect(BRIDGE_KT).toContain('if (viewport != null && viewport != bounds) WenkuFlightBridge.cancel()');
  });

  it('L167-172 组合期两道提前 return（reduceMotion 时一帧都不画）', () => {
    expect(BRIDGE_KT).toContain('val root = viewport ?: return@Box');
    expect(BRIDGE_KT).toContain('val request = current ?: return@Box');
    expect(BRIDGE_KT).toContain('if (reduceMotion) return@Box');
  });

  it('L181-193 `source.bounds = fitWenkuCover(shelfBounds, coverSize)`（已内缩）', () => {
    expect(BRIDGE_KT).toContain('bounds = fitWenkuCover(shelfBounds, coverSize)');
    expect(FLIGHT_TS).toContain('source: fitWenkuCover(shelfBounds, coverSize),');
  });
});

describe('① silhouetteBounds：必须用已内缩的 source 矩形', () => {
  it('渲染层传的是 frame.source（= Kotlin 的 from.bounds），不是 returnBounds', () => {
    expect(COVER_TSX).toContain('silhouetteBounds: frame.source,');
    expect(COVER_TSX).not.toContain('silhouetteBounds: frame.request.returnBounds ?? frame.source');
  });

  it('唇边落在 source 底边 + 28px（Kotlin `lipHeightPx = 28f * units`）', () => {
    const source = { left: 20, top: 100, right: 140, bottom: 280 };
    // returnBounds 比 source 更宽更高（3D 书架的斜切四边形 / 未内缩落点）
    const returnBounds = { left: 10, top: 90, right: 170, bottom: 300 };
    const base = {
      progress: 0.06,
      seamless: false,
      departing: true,
      begin: source,
      end: { left: 0, top: 0, right: 400, bottom: 800 },
      cornerRadiusPx: 12,
      density: 1,
    };
    const withSource = coverFlightFramePlan({ ...base, silhouetteBounds: source });
    const withReturn = coverFlightFramePlan({ ...base, silhouetteBounds: returnBounds });
    expect(withSource?.occlusion).not.toBeNull();
    expect(withReturn?.occlusion).not.toBeNull();
    // source 分支：唇边 = [source.left, source.bottom, source.right, source.bottom + 28]
    expect(withSource!.occlusion!.lip).toEqual({ left: 20, top: 280, right: 140, bottom: 308 });
    // returnBounds 分支会把唇边整体撑大 30px 宽、20px 下移 —— 就是被修掉的那个偏差
    expect(withReturn!.occlusion!.lip).toEqual({ left: 10, top: 300, right: 170, bottom: 328 });
    // 半径跟着 cornerRadiusPx 走，两者相同（说明差异只在几何，不在半径）
    expect(withSource!.occlusion!.radiusPx).toBe(withReturn!.occlusion!.radiusPx);
  });
});

describe('②③ CSS 变换：rotateZ + 中心原点 + 各向同性 scale', () => {
  const plan = (() => {
    const result = coverFlightFramePlan({
      progress: 0.3,
      seamless: false,
      departing: true,
      begin: { left: 0, top: 0, right: 120, bottom: 164 },
      end: { left: 0, top: 0, right: 390, bottom: 844 },
      silhouetteBounds: { left: 0, top: 0, right: 120, bottom: 164 },
      cornerRadiusPx: 12,
      density: 1,
    });
    if (result === null) throw new Error('plan 不应为 null');
    return result;
  })();

  it('`rotateZ`（平面内旋转），不是 `rotateX`', () => {
    const css = coverFlightCss(plan);
    const transform = String(css.transform);
    expect(transform).toContain('rotateZ(');
    expect(transform).not.toContain('rotateX(');
    expect(transform).toContain(`rotateZ(${String(plan.rollDegrees)}deg)`);
  });

  it('`translateY(-liftPx)` 与 `transform-origin: 50% 50%`（绕矩形中心）', () => {
    const css = coverFlightCss(plan);
    expect(String(css.transform)).toContain(`translateY(${String(-plan.liftPx)}px)`);
    expect(css.transformOrigin).toBe('50% 50%');
  });

  it('`scale` = 网格包围盒水平跨度 / 矩形宽（各向同性收缩比）', () => {
    const css = coverFlightCss(plan);
    const width = rectWidth(plan.rect);
    const xs: number[] = [];
    for (let i = 0; i < plan.meshPositions.length; i += 2) xs.push(plan.meshPositions[i] ?? 0);
    const expected = (Math.max(...xs) - Math.min(...xs)) / width;
    expect(String(css.transform)).toContain(`scale(${String(expected)})`);
    // 网格确实是 (ROWS+1)×COLUMNS 个顶点（Kotlin WENKU_MESH_ROWS=32 / COLUMNS=17）
    expect(plan.meshPositions.length).toBe((32 + 1) * 17 * 2);
    /*
     * `depthAt` 的 `breeze` 项可正可负（`3 * breeze * sin(pπ)`），因此逐顶点 scale
     * 会**略大于 1**（本帧实测 1.0957）。这是 Kotlin 的 `WenkuPaperMesh.fill` 原样行为
     * ——「纸被吹起来时局部会撑出矩形边界」—— 不是渲染层的误差。这里只钉住
     * 「收缩比必须是有限正数、且与网格一致」，不臆造 ≤1 的上界。
     */
    expect(Number.isFinite(expected)).toBe(true);
    expect(expected).toBeGreaterThan(0);
    // 网格就是 `paperMeshPositions(heroClock(progress), w, h)`（渲染层没有自算）
    expect(plan.meshPositions).toEqual(
      paperMeshPositions(heroClock(0.3), rectWidth(plan.rect), rectHeight(plan.rect)),
    );
  });

  it('矩形宽高直接取自 plan.rect（外轮廓由 rect 决定）', () => {
    const css = coverFlightCss(plan);
    expect(css.left).toBe(`${String(plan.rect.left)}px`);
    expect(css.top).toBe(`${String(plan.rect.top)}px`);
    expect(css.width).toBe(`${String(rectWidth(plan.rect))}px`);
    expect(css.height).toBe(`${String(rectHeight(plan.rect))}px`);
    expect(css.borderRadius).toBe(`${String(plan.flightRadius)}px`);
    expect(css.opacity).toBe(String(plan.opacity));
  });
});

describe('④ 视口变化判据：Rect 四边界', () => {
  it('bridge 比较 left/top/right/bottom 四个字段，不再只比宽高', () => {
    expect(BRIDGE_TSX).toContain('previous.left !== bounds.left');
    expect(BRIDGE_TSX).toContain('previous.top !== bounds.top');
    expect(BRIDGE_TSX).toContain('previous.right !== bounds.right');
    expect(BRIDGE_TSX).toContain('previous.bottom !== bounds.bottom');
    expect(BRIDGE_TSX).not.toContain('previous.width !== rect.width');
  });
});

describe('⑤ reduceMotion：组合期挡掉绘制', () => {
  it('覆盖层 frame 的 useMemo 里有 `if (reduceMotion) return null`（Kotlin `if (reduceMotion) return@Box`）', () => {
    // Kotlin L168-176 的四道提前 return 在 `WenkuFlightOverlay` 的 Box 体内，
    // 端口对应 `WenkuFlightBridge.tsx` 的 frame 计算（不是 `WenkuCoverFlight`）。
    expect(BRIDGE_TSX).toContain('if (reduceMotion) return null;');
  });

  it('渲染层自己也在 effect 里立刻 finish（Kotlin L462-469 snapTo(1f) + finish.value()）', () => {
    expect(COVER_TSX).toContain('if (reduceMotion) {');
    expect(COVER_TSX).toContain('finishRef.current();');
  });

  it('renderCover 只在 frame 非空时渲染，减少动效下覆盖层保持 idle', () => {
    expect(BRIDGE_TSX).toContain('{frame !== null ? renderCover(frame) : null}');
    expect(BRIDGE_TSX).toContain("data-wenku-flight={frame === null ? 'idle' : 'active'}");
  });
});
