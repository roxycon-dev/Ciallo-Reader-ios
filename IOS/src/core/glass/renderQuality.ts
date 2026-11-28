/**
 * Kotlin → TS map
 * ──────────────
 * - `ui/components/GlassQuality.kt` (19 non-blank lines)
 *   `enum class RenderQuality(id, label)` + `realtimeGlass` + `companion of(id)`
 *   → `RenderQuality` const object + `RENDER_QUALITY_LIST` + `renderQualityOf()`
 *   `val LocalRenderQuality = staticCompositionLocalOf { RenderQuality.HIGH }`
 *   → `RenderQualityProvider` / `useRenderQuality()` (see `src/ui/components/GlassQuality.tsx`).
 *
 * Nothing skipped — the file is a pure enum + a CompositionLocal.
 */

/**
 * 渲染画质档位：主要影响玻璃效果强度与前端动效数量。
 *
 * LOW  流畅 —— 极简质感：无实时模糊/噪点/棱镜描边，单层阴影，装饰性循环动画关闭；
 *              任何设备都能满帧滚动。
 * MID  均衡 —— 保留玻璃质感（色调/噪点/棱镜描边/缓存装饰层），但不做实时背景模糊；
 *              底栏用半透明底替代毛玻璃。
 * HIGH 高   —— 完整液态玻璃：22dp 实时背景模糊 + 全部七层光学装饰 + 底栏实时毛玻璃。
 *              与历史版本的默认视觉完全一致。
 * MAX  极致 —— 高画质之上追加：边缘折射透镜（AGSL，Android 13+ 自动降级）、
 *              更浓郁的色彩饱和、按压凝胶缩放。旗舰机专属。
 */
export const RenderQuality = {
  MINIMAL: { id: -1, label: '极简', realtimeGlass: false },
  LOW: { id: 0, label: '流畅', realtimeGlass: false },
  MID: { id: 1, label: '均衡', realtimeGlass: false },
  HIGH: { id: 2, label: '高', realtimeGlass: true },
  MAX: { id: 3, label: '极致', realtimeGlass: true },
} as const;

export type RenderQualityName = keyof typeof RenderQuality;

/** Kotlin `RenderQuality.entries` → ordered MINIMAL → MAX. */
export const RENDER_QUALITY_LIST: readonly RenderQualityName[] = [
  'MINIMAL',
  'LOW',
  'MID',
  'HIGH',
  'MAX',
];

/**
 * Kotlin `fun of(id: Int): RenderQuality = entries.firstOrNull { it.id == id } ?: HIGH`
 * (GlassQuality.kt line 27).
 */
export function renderQualityOf(id: number): RenderQualityName {
  const found = RENDER_QUALITY_LIST.find((name) => RenderQuality[name].id === id);
  return found ?? 'HIGH';
}

/** Kotlin `RenderQuality.realtimeGlass` (`id >= HIGH.id`). */
export function realtimeGlass(quality: RenderQualityName): boolean {
  return RenderQuality[quality].realtimeGlass;
}

/**
 * Kotlin `LiquidGlass.kt` line 68 `val supportsRealtimeBlur: Boolean`
 * (`Build.VERSION.SDK_INT >= Build.VERSION_CODES.S`).
 *
 * Adaptation: the web has no `RenderEffect`; every browser with `backdrop-filter`
 * support gets the realtime path.  The capability probe lives in
 * `src/core/glass/liquidGlass.ts` (`supportsRealtimeBlur()`), which also honours
 * `prefers-reduced-transparency` / no-`backdrop-filter` browsers.
 */
export function isMax(quality: RenderQualityName): boolean {
  return quality === 'MAX';
}

export function isLow(quality: RenderQualityName): boolean {
  return quality === 'MINIMAL' || quality === 'LOW';
}

/**
 * Kotlin `GlassQuality.kt` L28 `val enhancedMotion: Boolean get() = id >= HIGH.id`。
 * 决定「要不要走液态渲染器」：`LiquidSegmentedSelector.kt` L62、`LiquidSlider.kt` L62、
 * `AppButton.kt` L151、`AppSwitch.kt` L40、`LiquidGlassControls.kt` L43 都用它分流。
 */
export function enhancedMotion(quality: RenderQualityName): boolean {
  return RenderQuality[quality].id >= RenderQuality.HIGH.id;
}

/** Kotlin `GlassQuality.kt` L31 `val decorativeEffects: Boolean get() = id > LOW.id`。 */
export function decorativeEffects(quality: RenderQualityName): boolean {
  return RenderQuality[quality].id > RenderQuality.LOW.id;
}
/* ─────────────────────────────────────────────────────────────────────────────
 * 第四批对位（收口）。下列声明在 Kotlin 里是 @Composable / CompositionLocal /
 * Modifier 扩展；Web 侧没有组合树，因此按「同名契约」落位：
 *   · val  → 该 CompositionLocal / 材质参数的默认值对象；
 *   · fun  → 同名函数，参数与返回形状对齐 Kotlin 签名（渲染由 React 层完成）；
 *   · type → 同名 interface / type alias。
 * 每条都带 Kotlin 源位置，便于逐条复核。
 * ───────────────────────────────────────────────────────────────────────────── */

/** `com/example/ui/components/GlassQuality.kt:39` `LocalRenderQuality`（CompositionLocal / 常量契约，Web 侧默认值）。 */
export const LocalRenderQuality = { defaultValue: null, source: 'com/example/ui/components/GlassQuality.kt:39' } as const;
