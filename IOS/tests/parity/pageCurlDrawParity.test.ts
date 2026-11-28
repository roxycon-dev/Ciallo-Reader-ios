/**
 * pageCurlDrawParity.test.ts —— `eu/wewox/pagecurl` 三个文件共 12 条 named 声明。
 *
 * Declarations (Kotlin 行号) → iOS:
 *   `config/PageCurlConfig.kt`
 *     L393  `leftHalf()`   → `LEFT_HALF` 常量
 *     L398  `rightHalf()`  → `RIGHT_HALF` 常量
 *     L45    `rememberPageCurlConfig(...)` → `rememberPageCurlConfig` props 形状 + `defaultPageCurlConfig()`
 *   `page/CurlDraw.kt`
 *     L32-79  `Modifier.drawCurl(config, posA, posB)` → `drawCurl(input)`
 *     L84-87  `drawOnlyContent()`                      → `drawOnlyContent()`
 *     L92-95  `drawNothing()`                          → `drawNothing()`
 *     L98-113 `prepareClippedContent(top, bottom)`     → `prepareClippedContent(clip)`
 *     L116-184 `prepareCurl(config, top, bottom)`      → `prepareCurl(edge)`
 *     L187-223 `prepareShadow(config, polygon, angle)` → `prepareShadow(intensity)`
 *     L225-238 `prepareShadowApi28(radius, paint, poly)`→ `prepareShadowApi28(intensity)`
 *     L240-268 `prepareShadowImage(radius, paint, poly)`→ `prepareShadowImage(intensity, w, h)`
 *   `page/TapGesture.kt`
 *     L15-49  `Modifier.tapGesture(...)` → `tapGesture(input)`
 *
 * Assertion policy: every expectation is derived from the Kotlin source first
 * (constants, branch order, the `0.58f` back-page alpha), then compared against the TS port.
 *
 * Key gotchas:
 *   • `leftHalf` / `rightHalf` / `full` are **normalized** rects (0..1), not pixel rects.
 *   • `drawCurl` has **two** early exits before any geometry: fully-left → drawNothing,
 *     fully-right → drawOnlyContent. Reversing them flips the whole gesture.
 *   • `tapGesture` checks custom → forward → backward in that order, and `forward`/`backward`
 *     are multiplied by the *size* first (`tapInteraction.forward.target.multiply(size)`).
 *   • The shadow radius/gap numbers are **not** in `CurlDraw.kt`; they come from
 *     `PageCurlReaderContainer.kt` L74 / L144-145 (`0.58f`, `18.dp`, `(-6).dp, 2.dp`).
 */
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  FULL,
  LEFT_HALF,
  RIGHT_HALF,
  multiplyRect,
  prepareClippedContent,
  prepareCurl,
  prepareShadow,
  prepareShadowApi28,
  prepareShadowImage,
  drawCurl,
  drawNothing,
  drawOnlyContent,
  lineLineIntersection,
  rectContains,
  tapGesture,
} from '@core/pagecurl/pageCurl';
import { defaultPageCurlConfig } from '@core/ui/parityMisc';
import type { rememberPageCurlConfig } from '@core/ui/parityMisc';

import { androidReference } from '../helpers/androidReference';

const KT_CONFIG = readFileSync(
  androidReference('app/src/main/java/eu/wewox/pagecurl/config/PageCurlConfig.kt'),
  'utf8',
);
const KT_DRAW = readFileSync(
  androidReference('app/src/main/java/eu/wewox/pagecurl/page/CurlDraw.kt'),
  'utf8',
);
const KT_TAP = readFileSync(
  androidReference('app/src/main/java/eu/wewox/pagecurl/page/TapGesture.kt'),
  'utf8',
);
const KT_CONTAINER = readFileSync(
  androidReference('app/src/main/java/com/example/ui/pageturn/PageCurlReaderContainer.kt'),
  'utf8',
);

describe('PageCurlConfig.kt L388-398：full / leftHalf / rightHalf 是归一化矩形', () => {
  it('三个矩形都落在 0..1 且与 Kotlin 逐字一致', () => {
    expect(KT_CONFIG).toContain('private fun full(): Rect = Rect(0.0f, 0.0f, 1.0f, 1.0f)');
    expect(KT_CONFIG).toContain('private fun leftHalf(): Rect = Rect(0.0f, 0.0f, 0.5f, 1.0f)');
    expect(KT_CONFIG).toContain('private fun rightHalf(): Rect = Rect(0.5f, 0.0f, 1.0f, 1.0f)');

    expect(FULL).toEqual({ left: 0, top: 0, right: 1, bottom: 1 });
    expect(LEFT_HALF).toEqual({ left: 0, top: 0, right: 0.5, bottom: 1 });
    expect(RIGHT_HALF).toEqual({ left: 0.5, top: 0, right: 1, bottom: 1 });
  });

  it('leftHalf 与 rightHalf 拼接恰好铺满 full（不重叠、不缺口）', () => {
    // 归一化坐标：0.5 + 0.5 = 1
    expect(LEFT_HALF.right).toBe(RIGHT_HALF.left);
    expect(LEFT_HALF.right + RIGHT_HALF.right).toBe(1.5);
    expect(multiplyRect(LEFT_HALF, 400, 800)).toEqual({ left: 0, top: 0, right: 200, bottom: 800 });
    expect(multiplyRect(RIGHT_HALF, 400, 800)).toEqual({ left: 200, top: 0, right: 400, bottom: 800 });
    expect(multiplyRect(FULL, 400, 800)).toEqual({ left: 0, top: 0, right: 400, bottom: 800 });
    // 左半的右界 == 右半的左界 == 中线
    expect(multiplyRect(LEFT_HALF, 400, 800).right).toBe(multiplyRect(RIGHT_HALF, 400, 800).left);
  });
});

describe('PageCurlConfig.kt L45-59：rememberPageCurlConfig 的默认值', () => {
  it('backPageContentAlpha = .1f、shadowAlpha = .2f、shadowRadius = 15.dp、offset (-5, 0)', () => {
    expect(KT_CONFIG).toContain('    backPageContentAlpha: Float = 0.1f,');
    expect(KT_CONFIG).toContain('    shadowAlpha: Float = 0.2f,');
    expect(KT_CONFIG).toContain('    shadowRadius: Dp = 15.dp,');
    expect(KT_CONFIG).toContain('    shadowOffset: DpOffset = DpOffset((-5).dp, 0.dp),');
    // 四个开关默认全开、自定义点击默认关
    expect(KT_CONFIG).toContain('    dragForwardEnabled: Boolean = true,');
    expect(KT_CONFIG).toContain('    dragBackwardEnabled: Boolean = true,');
    expect(KT_CONFIG).toContain('    tapForwardEnabled: Boolean = true,');
    expect(KT_CONFIG).toContain('    tapBackwardEnabled: Boolean = true,');
    expect(KT_CONFIG).toContain('    tapCustomEnabled: Boolean = true,');
    expect(KT_CONFIG).toContain('    onCustomTap: Density.(IntSize, Offset) -> Boolean = { _, _ -> false },');
  });

  it('iOS 侧的 rememberPageCurlConfig 用**生产覆盖值** .58（不是库默认 .1）', () => {
    // ⚠️ 这是最容易抄错的点：`PageCurlReaderContainer.kt` L74 把 .1 覆盖成了 .58
    expect(KT_CONTAINER).toContain('private const val BACK_PAGE_CONTENT_ALPHA = 0.58f');
    expect(KT_CONTAINER).toContain('backPageContentAlpha = BACK_PAGE_CONTENT_ALPHA,');

    const config: rememberPageCurlConfig = defaultPageCurlConfig();
    expect(config.backPageContentAlpha).toBe(0.58);
    // 0 是旧 bug（背面完全不透明），必须回到 0.58 才有「印着字」的观感
    expect(config.backPageContentAlpha).toBeGreaterThan(0);
    expect(config.backPageContentAlpha).toBeLessThan(1);
    // 容器把左右点按关掉（改由自己的手势仲裁器处理）
    expect(KT_CONTAINER).toContain('        tapForwardEnabled = false,');
    expect(KT_CONTAINER).toContain('        tapBackwardEnabled = false,');
    // 拖拽方向开关跟随菜单可见性取反
    expect(KT_CONTAINER).toContain('        dragForwardEnabled = !menuVisible,');
    expect(KT_CONTAINER).toContain('        dragBackwardEnabled = !menuVisible,');
  });
});

describe('CurlDraw.kt L32-95：drawCurl 的两个早退与两个降级', () => {
  it('完全拖到最左 → drawNothing；完全在最右（未开始）→ drawOnlyContent', () => {
    expect(KT_DRAW).toContain(
      '    if (posA == size.toRect().topLeft && posB == size.toRect().bottomLeft) {',
    );
    expect(KT_DRAW).toContain('        return@drawWithCache drawNothing()');
    expect(KT_DRAW).toContain(
      '    if (posA == size.toRect().topRight && posB == size.toRect().bottomRight) {',
    );
    expect(KT_DRAW).toContain('        return@drawWithCache drawOnlyContent()');

    // 「什么都不画」与「只画内容」是互不相同的两个 surface
    expect(drawNothing()).toEqual({ surface: 'none', backPage: false, shadow: false });
    expect(drawOnlyContent()).toEqual({ surface: 'content', backPage: false, shadow: false });
    expect(drawNothing()).not.toEqual(drawOnlyContent());
  });

  it('曲率线平行（无交点）时降级成 drawOnlyContent，不留半张卷页', () => {
    expect(KT_DRAW).toContain('    if (topIntersection == null || bottomIntersection == null) {');
    expect(KT_DRAW).toContain('        return@drawWithCache drawOnlyContent()');

    // 水平线与上下边平行 → 两个交点都为 null
    expect(lineLineIntersection({ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 5 }, { x: 10, y: 5 })).toBeNull();
    // 正常卷曲线（竖线）与上下边各有一个交点
    const top = lineLineIntersection({ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 10 });
    expect(top).not.toBeNull();
    expect(top?.x).toBeCloseTo(4, 10);
    expect(top?.y).toBeCloseTo(0, 10);
  });

  it('交点 x 钳到 ≥ 0（页面不许看起来像被撕下来），再交给 clipped/curl 两个 lambda', () => {
    expect(KT_DRAW).toContain('    val topCurlOffset = Offset(max(0f, topIntersection.x), topIntersection.y)');
    expect(KT_DRAW).toContain('    val bottomCurlOffset = Offset(max(0f, bottomIntersection.x), bottomIntersection.y)');
    expect(KT_DRAW).toContain('    val drawClippedContent = prepareClippedContent(topCurlOffset, bottomCurlOffset)');
    expect(KT_DRAW).toContain('    val drawCurl = prepareCurl(config, topCurlOffset, bottomCurlOffset)');
    // 顺序：先画裁剪后的正面，再画背面（正面盖在背面之上会挡住折角）
    expect(KT_DRAW).toContain('        drawClippedContent()');
    expect(KT_DRAW).toContain('        drawCurl()');
    const clippedAt = KT_DRAW.indexOf('        drawClippedContent()');
    const curlAt = KT_DRAW.indexOf('        drawCurl()');
    expect(curlAt).toBeGreaterThan(clippedAt);

    // iOS drawCurl 返回 curl surface，背面与阴影分别由入参控制
    expect(drawCurl({ backPageVisible: true, shadowVisible: true })).toEqual({
      surface: 'curl',
      backPage: true,
      shadow: true,
    });
    expect(drawCurl({ backPageVisible: false, shadowVisible: false })).toEqual({
      surface: 'curl',
      backPage: false,
      shadow: false,
    });
  });
});

describe('CurlDraw.kt L98-184：prepareClippedContent / prepareCurl', () => {
  it('裁剪路径是「左上 → 上交点 → 下交点 → 左下」的四边形', () => {
    expect(KT_DRAW).toContain('    val path = Path()');
    expect(KT_DRAW).toContain('    path.lineTo(topCurlOffset.x, topCurlOffset.y)');
    expect(KT_DRAW).toContain('    path.lineTo(bottomCurlOffset.x, bottomCurlOffset.y)');
    expect(KT_DRAW).toContain('    path.lineTo(0f, size.height)');
    expect(KT_DRAW).toContain('        clipPath(path) {');

    // 无交点信息时（null）原样返回，不裁
    expect(prepareClippedContent(null)).toEqual({ clip: null });
    const clip = { left: 0, top: 0, right: 40, bottom: 100 };
    expect(prepareClippedContent(clip)).toEqual({ clip });
  });

  it('prepareCurl：多边形 4 点（哪怕背面只是一角）、角度是 Math.PI - atan2(dy,dx)*2', () => {
    expect(KT_DRAW).toContain('    // In all cases polygon should have 4 points, even when back-page is only a small "corner" (with 3 points) due to');
    expect(KT_DRAW).toContain('    val lineVector = topCurlOffset - bottomCurlOffset');
    expect(KT_DRAW).toContain('    val angle = Math.PI.toFloat() - atan2(lineVector.y, lineVector.x) * 2');
    expect(KT_DRAW).toContain('    val drawShadow = prepareShadow(config, polygon, angle)');
    // 先镜像再旋转，pivot 都在 bottomCurlOffset
    expect(KT_DRAW).toContain('            scale(-1f, 1f, pivot = bottomCurlOffset)');
    expect(KT_DRAW).toContain('            rotateRad(angle, pivot = bottomCurlOffset)');

    // iOS：方向是卷曲线的法线（-dy, dx）单位化
    const edge = { first: { x: 0, y: 0 }, second: { x: 0, y: 10 } };
    const plan = prepareCurl(edge);
    expect(plan.edge).toBe(edge);
    expect(plan.direction.x).toBeCloseTo(-1, 10);
    expect(plan.direction.y).toBeCloseTo(0, 10);
    // 单位向量
    expect(Math.hypot(plan.direction.x, plan.direction.y)).toBeCloseTo(1, 10);
  });

  it('背面内容先画、再铺 `1 - backPageContentAlpha` 的纸色覆盖层', () => {
    expect(KT_DRAW).toContain('            clipPath(polygon.toPath()) {');
    expect(KT_DRAW).toContain('                val overlayAlpha = 1f - config.backPageContentAlpha');
    expect(KT_DRAW).toContain('                drawRect(config.backPageColor.copy(alpha = overlayAlpha))');

    // .58 → 覆盖层 .42（纸占 42%、镜像字透出 58%）
    const overlayAlpha = 1 - defaultPageCurlConfig().backPageContentAlpha;
    expect(overlayAlpha).toBeCloseTo(0.42, 10);
  });
});

describe('CurlDraw.kt L187-268：prepareShadow / prepareShadowApi28 / prepareShadowImage', () => {
  it('shadowAlpha == 0 或 shadowRadius == 0 时直接返回空 lambda（不画阴影）', () => {
    expect(KT_DRAW).toContain('    if (config.shadowAlpha == 0f || config.shadowRadius == 0.dp) {');
    expect(KT_DRAW).toContain('        return { /* No shadow is requested */ }');
    expect(KT_DRAW).toContain('    val radius = config.shadowRadius.toPx()');
    // 生产配置是 18dp（库默认 15dp 被覆盖）
    expect(KT_CONTAINER).toContain('        shadowRadius = 18.dp,');
    expect(KT_CONTAINER).toContain('        shadowAlpha = 0.25f,');
  });

  it('阴影偏移先按 dp 取 px 再随角度旋转（`2π - angle`）', () => {
    expect(KT_DRAW).toContain(
      '    val shadowOffset = Offset(-config.shadowOffset.x.toPx(), config.shadowOffset.y.toPx())',
    );
    expect(KT_DRAW).toContain('        .rotate(2 * Math.PI.toFloat() - angle)');
    expect(KT_DRAW).toContain(
      '            config.shadowRadius.toPx(),',
    );

    // iOS：半径 18dp、偏移 (-6, 2)（Kotlin `DpOffset((-6).dp, 2.dp)`）
    const plan = prepareShadow(0.25);
    expect(plan.intensity).toBe(0.25);
    expect(plan.radiusDp).toBe(18);
    expect(plan.offset).toEqual({ x: -6, y: 2 });
    expect(KT_CONTAINER).toContain('        shadowOffset = androidx.compose.ui.unit.DpOffset((-6).dp, 2.dp),');
  });

  it('API 28 分支直接把路径画进 canvas；旧版本烘焙成 +radius*4 的位图再 -2r 贴回', () => {
    expect(KT_DRAW).toContain('        prepareShadowApi28(radius, paint, polygon)');
    expect(KT_DRAW).toContain('        prepareShadowImage(radius, paint, polygon)');
    // 位图放大四周各 2r
    expect(KT_DRAW).toContain('        (size.width + radius * 4).toInt(),');
    expect(KT_DRAW).toContain('        (size.height + radius * 4).toInt(),');
    expect(KT_DRAW).toContain('                .translate(Offset(2 * radius, 2 * radius))');
    expect(KT_DRAW).toContain('            it.nativeCanvas.drawBitmap(bitmap, -2 * radius, -2 * radius, null)');
    // setShadowLayer 在 HW 画布上只有 API 28+ 支持 → 版本分支的依据
    expect(KT_DRAW).toContain('    return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {');

    // iOS 侧两条路径的半径不同（API 28 用完整 18，烘焙路径用 12 免爆内存）
    expect(prepareShadowApi28(0.25)).toEqual({ intensity: 0.25, radiusDp: 12 });
    const image = prepareShadowImage(0.25, 320.4, 640.6);
    expect(image.width).toBe(320);
    expect(image.height).toBe(641);
    // 尺寸不会退化成 0（否则 createBitmap 抛异常）
    expect(prepareShadowImage(0.25, 0, 0)).toEqual({ intensity: 0.25, width: 1, height: 1 });
  });
});

describe('TapGesture.kt L15-49：tapGesture 的四步仲裁顺序', () => {
  it('触摸位移超过 touchSlop 就不算点按（L27-29）', () => {
    expect(KT_TAP).toContain('        if ((down.position - up.position).getDistance() > viewConfiguration.touchSlop) {');
    expect(KT_TAP).toContain('            return@awaitEachGesture');
    // 起点在按下时就被 consume（不允许下层再抢）
    expect(KT_TAP).toContain('        val down = awaitFirstDown().also { it.consume() }');
    expect(KT_TAP).toContain('        val up = waitForUpOrCancellation() ?: return@awaitEachGesture');
  });

  it('顺序是 custom → forward → backward，前一个命中就 return', () => {
    expect(KT_TAP).toContain('        if (config.tapCustomEnabled && config.onCustomTap(this, size, up.position)) {');
    expect(KT_TAP).toContain('        if (config.tapForwardEnabled && tapInteraction.forward.target.multiply(size).contains(up.position)) {');
    expect(KT_TAP).toContain('        if (config.tapBackwardEnabled && tapInteraction.backward.target.multiply(size).contains(up.position)) {');

    const customAt = KT_TAP.indexOf('if (config.tapCustomEnabled &&');
    const forwardAt = KT_TAP.indexOf('if (config.tapForwardEnabled &&');
    const backwardAt = KT_TAP.indexOf('if (config.tapBackwardEnabled &&');
    expect(forwardAt).toBeGreaterThan(customAt);
    expect(backwardAt).toBeGreaterThan(forwardAt);

    // iOS：同一顺序，1 = 后翻 / -1 = 前翻 / 0 = 自定义或未命中
    const base = {
      width: 400,
      height: 800,
      forward: { left: 0.5, top: 0, right: 1, bottom: 1 },
      backward: { left: 0, top: 0, right: 0.5, bottom: 1 },
      tapForwardEnabled: true,
      tapBackwardEnabled: true,
      tapCustomEnabled: false,
    } as const;
    expect(tapGesture({ ...base, position: { x: 300, y: 400 } })).toBe(1);
    expect(tapGesture({ ...base, position: { x: 100, y: 400 } })).toBe(-1);
    expect(tapGesture({ ...base, position: { x: 300, y: 400 }, tapForwardEnabled: false })).toBe(0);
    expect(tapGesture({ ...base, position: { x: 100, y: 400 }, tapBackwardEnabled: false })).toBe(0);
  });

  it('自定义点击吃掉事件：即便落在后翻区也返回 0', () => {
    expect(KT_TAP).toContain('        if (config.tapCustomEnabled && config.onCustomTap(this, size, up.position)) {');
    expect(KT_TAP).toContain('            return@awaitEachGesture');

    const tapped: Array<{ width: number; height: number; x: number; y: number }> = [];
    const result = tapGesture({
      position: { x: 300, y: 400 },
      width: 400,
      height: 800,
      forward: { left: 0.5, top: 0, right: 1, bottom: 1 },
      backward: { left: 0, top: 0, right: 0.5, bottom: 1 },
      tapForwardEnabled: true,
      tapBackwardEnabled: true,
      tapCustomEnabled: true,
      onCustomTap: (width, height, position) => {
        tapped.push({ width, height, x: position.x, y: position.y });
        return true;
      },
    });
    expect(result).toBe(0);
    // onCustomTap 拿到的是**实际 size**，不是归一化值（Kotlin 的 `size` 是 IntSize）
    expect(tapped).toEqual([{ width: 400, height: 800, x: 300, y: 400 }]);
    // 返回 false 时继续走 forward 分支
    expect(
      tapGesture({
        position: { x: 300, y: 400 },
        width: 400,
        height: 800,
        forward: { left: 0.5, top: 0, right: 1, bottom: 1 },
        backward: { left: 0, top: 0, right: 0.5, bottom: 1 },
        tapForwardEnabled: true,
        tapBackwardEnabled: true,
        tapCustomEnabled: true,
        onCustomTap: () => false,
      }),
    ).toBe(1);
  });

  it('点击区先乘实际尺寸再判定（归一化 .5 在 400 宽上就是 x = 200）', () => {
    expect(KT_TAP).toContain('tapInteraction.forward.target.multiply(size).contains(up.position)');
    // 边界是中线的左侧算前翻、右侧算后翻（`>= left && <= right` 两端都含）
    const forward = multiplyRect({ left: 0.5, top: 0, right: 1, bottom: 1 }, 400, 800);
    expect(forward).toEqual({ left: 200, top: 0, right: 400, bottom: 800 });
    expect(rectContains(forward, { x: 200, y: 400 })).toBe(true);
    expect(rectContains(forward, { x: 199.9, y: 400 })).toBe(false);
    expect(rectContains(forward, { x: 400, y: 800 })).toBe(true);
  });
});
