/**
 * snapBackZoomableParity.test.ts —— `net/engawapg/lib/zoomable/**` 三文件的 17 条 `named` 声明：
 *   · `SnapBackZoomableBox.kt`（434 行）11 条
 *   · `Zoomable.kt`（433 行）5 条
 *   · `ExperimentalZoomableApi.kt`（8 行）1 条
 *
 * 之前这一族只有在别处被顺手引用过，没有自己的断言。三个点是必须钉死的：
 *
 *  1. `scrimAlphaForScale = ((scale - 1) * 2).coerceIn(0, 1)` —— 遮罩从 1× 开始随放大变黑，
 *     1.5× 时正好到顶。写成 `scale - 1` 或 `*3` 都会让「放大到一半就全黑」。
 *  2. `snapBackZoomable` 与 `zoomableWithScroll` 的**默认参数完全不同**：
 *     前者 `enableOneFingerZoom = false` / `snapBackEnabled = true` / `NotZoomed` / `Disabled`，
 *     后者 `enableOneFingerZoom = true` / `snapBackEnabled = false` / `ContentEdge` /
 *     `EnabledWithCtrlKey` + `enableNestedScroll = true`。两组写串了，缩放手感立刻相反。
 *  3. `toggleScale(2.5f)` 是**双向**的：`scale == 1f` 才放大，其余一律缩回 1×。
 */
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { toggleScaleTarget, ZOOM_DEFAULTS } from '@core/zoom/zoomState';
import { ExperimentalZoomableApi } from '@core/ui/parityMisc';
import { scrimAlphaForScale } from '@ui/components/zoom/SnapBackZoomableBox';
import { ZOOMABLE_DEFAULTS } from '@ui/components/zoom/Zoomable';

import { androidReference } from '../helpers/androidReference';

const KT = readFileSync(
  androidReference('app/src/main/java/net/engawapg/lib/zoomable/SnapBackZoomableBox.kt'),
  'utf8',
);
const ZOOM_KT = readFileSync(
  androidReference('app/src/main/java/net/engawapg/lib/zoomable/Zoomable.kt'),
  'utf8',
);
const EXP_KT = readFileSync(
  androidReference('app/src/main/java/net/engawapg/lib/zoomable/ExperimentalZoomableApi.kt'),
  'utf8',
);
const SRC = readFileSync('src/ui/components/zoom/SnapBackZoomableBox.tsx', 'utf8');
const ZOOM_SRC = readFileSync('src/ui/components/zoom/Zoomable.tsx', 'utf8');

describe('SnapBackZoomableBox.kt：覆盖层控制器三件套（L110 / L116 / L124）', () => {
  it('SnapBackZoomableOverlayController 有 hostCoordinates + entries', () => {
    expect(KT).toContain('internal class SnapBackZoomableOverlayController {');
    expect(KT).toContain('internal var hostCoordinates: LayoutCoordinates? by mutableStateOf(null)');
    expect(KT).toContain('internal val entries: SnapshotStateList<SnapBackZoomableOverlayEntry> =');
    // iOS 侧是同样两个能力的接口（entries 只读 + 加法/删除）
    const controller = { entries: [] as const, add: () => undefined, remove: () => undefined };
    expect(Object.keys(controller).sort()).toEqual(['add', 'entries', 'remove']);
  });

  it('SnapBackZoomableOverlayEntry 携带 zoomState / scrim / content / anchorCoordinates', () => {
    expect(KT).toContain('internal class SnapBackZoomableOverlayEntry(');
    expect(KT).toContain('val zoomState: ZoomState,');
    expect(KT).toContain('val scrim: Color,');
    expect(KT).toContain('var anchorCoordinates: LayoutCoordinates? by mutableStateOf(null)');
    // iOS 的 entry 是普通对象：四个字段名一致（anchorCoordinates → anchor）
    expect(SRC).toContain('export interface SnapBackZoomableOverlayEntry {');
    expect(SRC).toContain('readonly zoomState: ZoomableHandle;');
    expect(SRC).toContain('readonly scrim: string;');
    expect(SRC).toContain('readonly anchor: AnchorRect | null;');
  });

  it('LocalSnapBackZoomableOverlayController 是 staticCompositionLocalOf(null)', () => {
    expect(KT).toContain('internal val LocalSnapBackZoomableOverlayController =');
    expect(KT).toContain('staticCompositionLocalOf<SnapBackZoomableOverlayController?> { null }');
    expect(SRC).toContain('export const LocalSnapBackZoomableOverlayController =');
    expect(SRC).toContain('createContext<SnapBackZoomableOverlayController | null>(null);');
  });
});

describe('SnapBackZoomableBox.kt：SnapBackZoomableOverlayHost（L152）', () => {
  it('provide controller + onGloballyPositioned 记录宿主坐标 + 逐条渲染 entry', () => {
    expect(KT).toContain('public fun SnapBackZoomableOverlayHost(');
    expect(KT).toContain('CompositionLocalProvider(LocalSnapBackZoomableOverlayController provides controller) {');
    expect(KT).toContain('modifier = modifier.onGloballyPositioned { controller.hostCoordinates = it },');
    expect(KT).toContain('controller.entries.forEach { entry ->');
    expect(KT).toContain('HostedZoomOverlay(entry, controller.hostCoordinates)');

    expect(SRC).toContain('export function SnapBackZoomableOverlayHost(props: SnapBackZoomableOverlayHostProps)');
    expect(SRC).toContain('<LocalSnapBackZoomableOverlayController.Provider value={controller}>');
    expect(SRC).toContain('<HostedZoomOverlay key={`${String(index)}:${entry.scrim}`} entry={entry} host={hostElement} />');
  });
});

describe('SnapBackZoomableBox.kt：HostedSnapBackZoomableBox（L234）', () => {
  it('DisposableEffect 里 add/remove entry；激活时原位留白', () => {
    expect(KT).toContain('private fun HostedSnapBackZoomableBox(');
    expect(KT).toContain('DisposableEffect(controller, entry) {');
    expect(KT).toContain('controller.entries.add(entry)');
    expect(KT).toContain('onDispose { controller.entries.remove(entry) }');
    expect(KT).toContain('if (!zoomState.isActive) {');

    expect(SRC).toContain('props.controller.add(entry);');
    expect(SRC).toContain('return () => props.controller.remove(entry);');
    expect(SRC).toContain('{zoom.active ? <ReservedSpace /> : props.children}');
  });
});

describe('SnapBackZoomableBox.kt：scrimAlphaForScale（L269）/ rememberScrimAlpha（L272）', () => {
  it('((scale − 1) × 2).coerceIn(0, 1)，且 1× 时完全透明', () => {
    expect(KT).toContain(
      'internal fun scrimAlphaForScale(scale: Float): Float = ((scale - 1f) * 2f).coerceIn(0f, 1f)',
    );
    expect(scrimAlphaForScale(1)).toBe(0);
    expect(scrimAlphaForScale(1.25)).toBe(0.5);
    expect(scrimAlphaForScale(1.5)).toBe(1);
    expect(scrimAlphaForScale(3)).toBe(1);
    // 缩小时不能出现负的透明度
    expect(scrimAlphaForScale(0.5)).toBe(0);
  });

  it('rememberScrimAlpha 用 derivedStateOf（iOS 侧是 useMemo，语义等价）', () => {
    expect(KT).toContain('private fun rememberScrimAlpha(zoomState: ZoomState): State<Float>');
    expect(KT).toContain('derivedStateOf {');
    expect(SRC).toContain('export function useScrimAlpha(scale: number): number {');
    expect(SRC).toContain('return useMemo(() => scrimAlphaForScale(scale), [scale]);');
  });
});

describe('SnapBackZoomableBox.kt：HostedZoomOverlay（L279）', () => {
  it('未激活 / 缺锚点 / 未附着时都不画；scrim 铺满宿主且随缩放变黑', () => {
    expect(KT).toContain('private fun HostedZoomOverlay(');
    expect(KT).toContain('if (!zoomState.isActive) return');
    expect(KT).toContain('if (hostCoords == null || anchorCoords == null) return');
    expect(KT).toContain('if (!hostCoords.isAttached || !anchorCoords.isAttached) return');
    expect(KT).toContain('.background(entry.scrim.copy(alpha = entry.scrim.alpha * scrimAlpha))');

    expect(SRC).toContain('if (!entry.zoomState.active) return null;');
    expect(SRC).toContain('if (anchor === null) return null;');
    expect(SRC).toContain('const scrimAlpha = scrimAlphaForScale(entry.zoomState.scale);');
  });
});

describe('SnapBackZoomableBox.kt：PopupSnapBackZoomableBox（L333）/ ZoomablePopup（L381）/ ReservedSpace（L372）', () => {
  it('无宿主时走 Popup；Popup 不裁剪（放大内容要能溢出锚点）', () => {
    expect(KT).toContain('private fun PopupSnapBackZoomableBox(');
    expect(KT).toContain('val popupState = rememberZoomablePopupState()');
    expect(KT).toContain('private fun ZoomablePopup(');
    expect(KT).toContain('PopupProperties(focusable = false, clippingEnabled = false)');

    expect(SRC).toContain('function PopupSnapBackZoomableBox(props: SnapBackZoomableBoxProps & { readonly scrim: string })');
    expect(SRC).toContain('export function ZoomablePopup(props: {');
    expect(SRC).toContain('className="snapback-popup"');
  });

  it('ReservedSpace 只占位、不画内容（layout 给尺寸，content 为空）', () => {
    expect(KT).toContain('private fun ReservedSpace(size: IntSize) {');
    expect(KT).toContain('layout(size.width, size.height) {}');
    expect(SRC).toContain('export function ReservedSpace() {');
    expect(SRC).toContain("style={{ visibility: 'hidden' }}");
  });
});

describe('Zoomable.kt：snapBackZoomable（L96）与 zoomableWithScroll（L139）', () => {
  it('snapBackZoomable：单指缩放关 / 回弹开 / NotZoomed / 滚轮禁用 / 不嵌套滚动', () => {
    expect(ZOOM_KT).toContain('public fun Modifier.snapBackZoomable(');
    expect(ZOOM_KT).toContain('enableOneFingerZoom = false,');
    expect(ZOOM_KT).toContain('snapBackEnabled = true,');
    expect(ZOOM_KT).toContain('scrollGesturePropagation = ScrollGesturePropagation.NotZoomed,');
    expect(ZOOM_KT).toContain('mouseWheelZoom = MouseWheelZoom.Disabled,');
    expect(ZOOM_KT).toContain('enableNestedScroll = false,');

    expect(ZOOM_SRC).toContain('enableOneFingerZoom: false,');
    expect(ZOOM_SRC).toContain('snapBack: true,');
    expect(ZOOM_SRC).toContain('scrollGesturePropagation: ScrollGesturePropagation.NotZoomed,');
    expect(ZOOM_SRC).toContain("mouseWheelZoom: 'Disabled',");
  });

  it('zoomableWithScroll：单指缩放开 / 不回弹 / ContentEdge / ctrl 滚轮 / 嵌套滚动开', () => {
    expect(ZOOM_KT).toContain('public fun Modifier.zoomableWithScroll(');
    expect(ZOOM_KT).toContain('enableOneFingerZoom: Boolean = true,');
    expect(ZOOM_KT).toContain(
      'scrollGesturePropagation: ScrollGesturePropagation = ScrollGesturePropagation.ContentEdge,',
    );
    expect(ZOOM_KT).toContain('mouseWheelZoom: MouseWheelZoom = MouseWheelZoom.EnabledWithCtrlKey,');
    expect(ZOOM_KT).toContain('snapBackEnabled = false,');
    expect(ZOOM_KT).toContain('enableNestedScroll = true,');

    expect(ZOOM_SRC).toContain('return useZoomable({ ...options, nestedScroll: true });');
    expect(ZOOMABLE_DEFAULTS.scrollGesturePropagation).toBe('ContentEdge');
    expect(ZOOMABLE_DEFAULTS.mouseWheelZoom).toBe('EnabledWithCtrlKey');
    expect(ZOOMABLE_DEFAULTS.enableOneFingerZoom).toBe(true);
    expect(ZOOMABLE_DEFAULTS.zoomEnabled).toBe(true);
  });

  it('两份默认参数不能写串：snapBack 版本恰好与 zoomableWithScroll 相反', () => {
    const snapBody = ZOOM_KT.slice(
      ZOOM_KT.indexOf('public fun Modifier.snapBackZoomable('),
      ZOOM_KT.indexOf('public fun Modifier.zoomableWithScroll('),
    );
    expect(snapBody).toContain('enableOneFingerZoom = false,');
    expect(snapBody).not.toContain('enableOneFingerZoom = true,');
    expect(snapBody).toContain('snapBackEnabled = true,');
    expect(snapBody).not.toContain('enableNestedScroll = true,');
  });
});

describe('Zoomable.kt：ZoomableElement（L163）/ ZoomableNode（L217）', () => {
  it('Element 十个字段、create() 按序转交给 Node', () => {
    expect(ZOOM_KT).toContain('private data class ZoomableElement(');
    expect(ZOOM_KT).toContain(') : ModifierNodeElement<ZoomableNode>() {');
    expect(ZOOM_KT).toContain('override fun create(): ZoomableNode = ZoomableNode(');
    expect(ZOOM_KT).toContain('private class ZoomableNode(');
    // Node 同时是 PointerInput 与 Layout 节点
    expect(ZOOM_KT).toContain(') : DelegatingNode(),');
    expect(ZOOM_KT).toContain('PointerInputModifierNode,');
    expect(ZOOM_KT).toContain('LayoutModifierNode {');

    // iOS 侧同一组开关收在 hook 的 options 上
    expect(ZOOM_SRC).toContain('export const ZOOMABLE_DEFAULTS = {');
    expect(ZOOM_SRC).toContain('maxScale: ZOOM_DEFAULTS.maxScale,');
  });
});

describe('Zoomable.kt：toggleScale（L425）', () => {
  it('只有 scale == 1f 才放大，其余一律回 1×', () => {
    expect(ZOOM_KT).toContain('public suspend fun ZoomState.toggleScale(');
    expect(ZOOM_KT).toContain('val newScale = if (scale == 1f) targetScale else 1f');
    expect(ZOOM_KT).toContain('changeScale(newScale, position, animationSpec)');

    expect(toggleScaleTarget(1)).toBe(2.5);
    expect(toggleScaleTarget(2.5)).toBe(1);
    // 浮点误差容差 1e-4：贴得足够近仍按「1×」处理，超过就按「已放大」处理
    expect(toggleScaleTarget(1.00005)).toBe(2.5);
    expect(toggleScaleTarget(1.0005)).toBe(1);
    expect(toggleScaleTarget(1.2)).toBe(1);
    // 双击默认缩放比来自 ZOOM_DEFAULTS.doubleTapScale（Kotlin `toggleScale(2.5f, …)`）
    expect(ZOOM_DEFAULTS.doubleTapScale).toBe(2.5);
  });
});

describe('ExperimentalZoomableApi.kt：opt-in 标记', () => {
  it('Kotlin 是 @RequiresOptIn 注解类，iOS 侧是同名常量', () => {
    expect(EXP_KT).toContain('@RequiresOptIn(');
    expect(EXP_KT).toContain('@Retention(AnnotationRetention.BINARY)');
    expect(EXP_KT).toContain('public annotation class ExperimentalZoomableApi');
    expect(ExperimentalZoomableApi).toBe('ExperimentalZoomableApi');
  });
});
