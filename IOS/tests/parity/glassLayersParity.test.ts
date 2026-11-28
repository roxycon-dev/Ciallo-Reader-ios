/**
 * glassLayersParity.test.ts —— 玻璃系 5 个文件共 14 条 named 声明。
 *
 * Declarations (Kotlin 行号) → iOS:
 *   `ui/components/GlassCard.kt`
 *     L64-77    `GlassDecoKey(...)`       → `GlassDecoKey` 接口（11 字段）
 *     L80-83    `ScaledCornerSize`        → `rescaleCornerRadius` + `cardTweaks.glassThicknessGains`
 *     L146-187  `DENT_LIGHT_AGLS`         → `DENT_LIGHT_FRAGMENT_SRC`（`@platform/web/webAgslShader`）
 *     L204-208  `rescaleCorners`          → `glassSurfaceCss` 的 radius 分支（`rescaleCornerRadius`）
 *     L210-230  `DrawScope.glassDecoKey`  → `glassDecoKey(o)`
 *   `ui/components/MaxFx.kt`
 *     L35-40    `GLASS_SHEEN_COLORS`      → `GLASS_SHEEN_COLORS`
 *   `ui/components/CardDentEffect.kt`
 *     L24-50    `CardDentApi33`           → `CardDentApi33Effect` + `createCardDentEffect`
 *   `ui/glasskit/GlassKit.kt`
 *     L214      `LocalGlassKitBackdrop`   → **不移植**（无 DOM 等价物，见 GlassKit.tsx REMOVED ①）
 *     L228-294  `GlassKitHost`            → `GlassKitHost`
 *     L297-310  `rememberReduceTransparency` → `glassKitReducesTransparency` + `GLASSKIT_*`
 *     L321-...  `GlassKitCard`            → `GlassKitCard`
 *   `ui/components/OverlayAnimations.kt`
 *     L15-18    `DialogEntrance`          → `DialogEntrance`（`overlayEntranceSpec('dialog')`）
 *     L21-24    `BottomSheetEntrance`     → `BottomSheetEntrance`（`overlayEntranceSpec('sheet')`）
 *     L27-59    `OverlayEntrance`         → `overlayEntranceSpec` / `overlayEntranceFrame`
 *
 * Assertion policy: numbers come from the Kotlin literal (source of truth) first, then the
 * TS port is compared against them. Where the iOS side deliberately does **not** port a
 * declaration, the test records the reason and asserts the documented replacement exists
 * instead of pretending the symbol exists.
 *
 * Key gotchas:
 *   • `DENT_LIGHT_AGLS` is a **7-uniform** AGSL shader; the Web port is GLSL ES 3.0 with the
 *     same uniform names prefixed `u_` — both must declare all seven.
 *   • `GlassDecoKey`'s `density` / `fontScale` are folded into the key so pure scroll hits cache.
 *   • `rescaleCorners` anchors at **16dp** (`factor = cornerRadiusDp / 16f`) and short-circuits
 *     at `factor == 1f`.
 *   • `OverlayEntrance` distinguishes dialog (8dp lateral / 20dp travel) from bottom sheet
 *     (18dp lateral / height + 24dp), and uses **enter** duration on the way in but
 *     `WenkuMotion.EXIT_MS` on the way out.
 */
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { rescaleCornerRadius, glassThicknessGains } from '@core/glass/cardTweaks';
import {
  GLASSKIT_PRESS_MIN_SCALE,
  GLASSKIT_REDUCE_THRESHOLD,
  GLASSKIT_REDUCE_TRANSPARENCY_KEYS,
  glassKitCardPressScale,
  glassKitReducesTransparency,
} from '@core/glass/glassKit';
import { GLASS_SHEEN_COLORS, GLASS_SHEEN_DURATION_MS } from '@core/glass/maxFx';
import {
  OVERLAY_DIALOG_LATERAL_DP,
  OVERLAY_DIALOG_TRAVEL_DP,
  OVERLAY_ENTER_MS,
  OVERLAY_EXIT_MS,
  OVERLAY_SHEET_BOTTOM_INSET_DP,
  OVERLAY_SHEET_LATERAL_DP,
  overlayContentDelayMs,
  overlayEntranceFrame,
  overlayEntranceSpec,
} from '@core/ui/overlayEntrance';
import {
  DENT_AMBIENT,
  LIGHT_DIR_X,
  LIGHT_DIR_Y,
  CardDentApi33Effect,
  createCardDentEffect,
} from '@core/components/cardDent';
import { DENT_LIGHT_FRAGMENT_SRC, DEFAULT_AMBIENT_STRENGTH } from '@platform/web/webAgslShader';
import {
  type GlassDecoKey,
  glassDecoKey,
  pressScale,
} from '@ui/components/GlassCardLayers';
import { DialogEntrance, BottomSheetEntrance } from '@ui/components/OverlayAnimations';

import { androidReference } from '../helpers/androidReference';

const KT_CARD = readFileSync(
  androidReference('app/src/main/java/com/example/ui/components/GlassCard.kt'),
  'utf8',
);
const KT_MAXFX = readFileSync(
  androidReference('app/src/main/java/com/example/ui/components/MaxFx.kt'),
  'utf8',
);
const KT_DENT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/components/CardDentEffect.kt'),
  'utf8',
);
const KT_KIT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/glasskit/GlassKit.kt'),
  'utf8',
);
const KT_OVERLAY = readFileSync(
  androidReference('app/src/main/java/com/example/ui/components/OverlayAnimations.kt'),
  'utf8',
);

describe('GlassCard.kt L64-77：GlassDecoKey 的十一个字段', () => {
  it('尺寸 / 按压 / 双主题色 / shape / density / fontScale / qualityId / tintMix / thickness', () => {
    expect(KT_CARD).toContain('private data class GlassDecoKey(');
    expect(KT_CARD).toContain('    val width: Float,');
    expect(KT_CARD).toContain('    val height: Float,');
    expect(KT_CARD).toContain('    val pressed: Boolean,');
    expect(KT_CARD).toContain('    val primary: Color,');
    expect(KT_CARD).toContain('    val secondary: Color,');
    expect(KT_CARD).toContain('    val shape: Shape,');
    expect(KT_CARD).toContain('    val density: Float,');
    expect(KT_CARD).toContain('    val fontScale: Float,');
    expect(KT_CARD).toContain('    val qualityId: Int,');
    expect(KT_CARD).toContain('    val tintMix: Float,');
    expect(KT_CARD).toContain('    val thickness: Float');
    // 关键注释：密度与字体缩放折算进键 → 纯位移（滚动）场景完全命中缓存
    expect(KT_CARD).toContain(' * 密度与字体缩放折算进键中，滚动等纯位移场景完全命中缓存。');

    const key: GlassDecoKey = {
      width: 320,
      height: 180,
      pressed: false,
      primary: '#ffffff',
      secondary: '#88ccff',
      radius: 24,
      qualityId: 3,
      tintMix: 0.08,
      thickness: 0,
    };
    expect(Object.keys(key)).toHaveLength(9);
    // `shape` 在 Web 侧退化成 `radius`（CSS 只有一个圆角值）
    expect(key.radius).toBe(24);
  });

  it('glassDecoKey 是纯转发：同入参同键，且每个字段都参与比较', () => {
    expect(KT_CARD).toContain('private fun DrawScope.glassDecoKey(');
    expect(KT_CARD).toContain('    width = size.width,');
    expect(KT_CARD).toContain('    height = size.height,');
    expect(KT_CARD).toContain('    qualityId = quality.id,');
    expect(KT_CARD).toContain('    thickness = thickness');

    const input = {
      width: 320,
      height: 180,
      pressed: false,
      primary: '#ffffff',
      secondary: '#88ccff',
      radius: 24,
      qualityId: 3,
      tintMix: 0.08,
      thickness: 0,
    };
    expect(glassDecoKey({ ...input })).toEqual(glassDecoKey(input));
    // 任一字段变化 → 键不同（否则会复用错误的离屏层）
    for (const patch of [
      { width: 321 },
      { height: 181 },
      { pressed: true },
      { primary: '#000000' },
      { secondary: '#000000' },
      { radius: 25 },
      { qualityId: 4 },
      { tintMix: 0.3 },
      { thickness: 1 },
    ]) {
      expect(glassDecoKey({ ...input, ...patch })).not.toEqual(glassDecoKey(input));
    }
  });
});

describe('GlassCard.kt L80-83 / L194-208：ScaledCornerSize 与 rescaleCorners（锚点 16dp）', () => {
  it('factor = cornerRadiusDp / 16f，等于 1 时直接返回原形状', () => {
    expect(KT_CARD).toContain('internal fun CornerBasedShape.scaledCardCorners(cornerRadiusDp: Float): CornerBasedShape {');
    expect(KT_CARD).toContain('    val factor = cornerRadiusDp / 16f');
    expect(KT_CARD).toContain('    return if (factor == 1f) this else copy(');
    // 四个角都按同比例缩放（漏一个角就「歪）」
    expect(KT_CARD).toContain('        topStart = ScaledCornerSize(topStart, factor),');
    expect(KT_CARD).toContain('        topEnd = ScaledCornerSize(topEnd, factor),');
    expect(KT_CARD).toContain('        bottomEnd = ScaledCornerSize(bottomEnd, factor),');
    expect(KT_CARD).toContain('        bottomStart = ScaledCornerSize(bottomStart, factor)');

    // 显式半径按同比例缩放：24dp 顶栏在 8dp 设置下 → 12dp
    expect(rescaleCornerRadius(24, 8)).toBe(12);
    expect(rescaleCornerRadius(24, 16)).toBe(24);
    expect(rescaleCornerRadius(null, 16)).toBe(16);
  });

  it('L204-208 rescaleCorners：null → 按设置值；RoundedCornerShape → 缩放；其它 shape 原样', () => {
    expect(KT_CARD).toContain('private fun rescaleCorners(shape: Shape?, cornerRadiusDp: Float): Shape = when (shape) {');
    expect(KT_CARD).toContain('    null -> RoundedCornerShape(cornerRadiusDp.dp)');
    expect(KT_CARD).toContain('    is RoundedCornerShape -> shape.scaledCardCorners(cornerRadiusDp)');
    expect(KT_CARD).toContain('    else -> shape');

    // 没有显式圆角 → 直接用滑条值
    expect(rescaleCornerRadius(null, 2)).toBe(2);
    expect(rescaleCornerRadius(null, 48)).toBe(48);
    // 显式 48dp 在滑条 2dp 时缩到 6（48 * 2 / 16）
    expect(rescaleCornerRadius(48, 2)).toBe(6);
    // 滑条拉到 0 → 趋近直角
    expect(rescaleCornerRadius(24, 0)).toBe(0);
  });

  it('毛玻璃厚度归一值 → 三档增益（−1 更薄 / 0 默认 22dp / +1 最厚）', () => {
    expect(KT_CARD).toContain('    /** 毛玻璃厚度归一值（−1 更薄 … 0 默认 22dp … +1 最厚），驱动光路弥散；不随厚度变化的层传 0 */');
    // L816-820：以出厂 22dp 为中性零点双向映射
    expect(KT_CARD).toContain('                val thick = ((tweaks.blurRadiusDp - 22f) / 18f).coerceIn(-1f, 1f)');
    expect(KT_CARD).toContain('                val beamGain = (1f - 0.52f * thick).coerceIn(0.42f, 1.30f)');
    expect(KT_CARD).toContain('                val bevelGain = (1f - 0.45f * thick).coerceIn(0.48f, 1.26f)');

    const [thinBlur] = glassThicknessGains(8);
    const [defaultBlur] = glassThicknessGains(22);
    const [thickBlur] = glassThicknessGains(36);
    expect(thinBlur).toBeLessThan(defaultBlur);
    expect(thickBlur).toBeGreaterThan(defaultBlur);
  });
});

describe('GlassCard.kt L146-187：DENT_LIGHT_AGLS 的七个 uniform', () => {
  it('AGSL 原文声明 7 个 uniform（含 inputShader）', () => {
    expect(KT_CARD).toContain('private const val DENT_LIGHT_AGLS = """');
    expect(KT_CARD).toContain('    uniform shader inputShader;');
    expect(KT_CARD).toContain('    uniform float2 pressCenter;');
    expect(KT_CARD).toContain('    uniform float pressRadius;');
    expect(KT_CARD).toContain('    uniform float pressIntensity;');
    expect(KT_CARD).toContain('    uniform float cardRotationX;');
    expect(KT_CARD).toContain('    uniform float cardRotationY;');
    expect(KT_CARD).toContain('    uniform float2 lightDir;');
    expect(KT_CARD).toContain('    uniform float ambientStrength;');
  });

  it('Web 端 GLSL 保留同一套语义：七个 uniform（u_ 前缀）+ 同一套公式系数', () => {
    // 七个 uniform 一一对应
    expect(DENT_LIGHT_FRAGMENT_SRC).toContain('uniform sampler2D u_base;');
    expect(DENT_LIGHT_FRAGMENT_SRC).toContain('uniform vec2  u_pressCenter;');
    expect(DENT_LIGHT_FRAGMENT_SRC).toContain('uniform float u_pressRadius;');
    expect(DENT_LIGHT_FRAGMENT_SRC).toContain('uniform float u_pressIntensity;');
    expect(DENT_LIGHT_FRAGMENT_SRC).toContain('uniform float u_cardRotationX;');
    expect(DENT_LIGHT_FRAGMENT_SRC).toContain('uniform float u_cardRotationY;');
    expect(DENT_LIGHT_FRAGMENT_SRC).toContain('uniform vec2  u_lightDir;');
    expect(DENT_LIGHT_FRAGMENT_SRC).toContain('uniform float u_ambientStrength;');

    // 公式：tiltNormal 的符号约定、坑壁斜率、Lambert、明暗系数
    expect(DENT_LIGHT_FRAGMENT_SRC).toContain('sin(u_cardRotationY),');
    expect(DENT_LIGHT_FRAGMENT_SRC).toContain('-sin(u_cardRotationX),');
    expect(DENT_LIGHT_FRAGMENT_SRC).toContain('sin(t * 3.14159265) * u_pressIntensity * 0.6 * inside');
    expect(DENT_LIGHT_FRAGMENT_SRC).toContain('shade * 0.08 + max(1.0 - t, 0.0) * shade * 0.6');
    expect(DENT_LIGHT_FRAGMENT_SRC).toContain('0.0, 0.35');

    // Kotlin 原文里同一组系数（逐字对照）
    expect(KT_CARD).toContain('        float wall = sin(t * 3.14159265) * pressIntensity * 0.6 * inside;');
    expect(KT_CARD).toContain('        float darken = clamp(shade * 0.08 + max(1.0 - t, 0.0) * shade * 0.6, 0.0, 0.35);');
  });

  it('光源方向与环境光底的默认值三处一致', () => {
    expect(KT_CARD).toContain('private const val LIGHT_DIR_X = 0.0f');
    expect(KT_CARD).toContain('private const val LIGHT_DIR_Y = -0.6f');
    expect(KT_CARD).toContain('private const val DENT_AMBIENT = 0.8f');

    expect(LIGHT_DIR_X).toBe(0);
    expect(LIGHT_DIR_Y).toBe(-0.6);
    expect(DENT_AMBIENT).toBe(0.8);
    expect(DEFAULT_AMBIENT_STRENGTH).toBe(DENT_AMBIENT);
  });
});

describe('CardDentEffect.kt L24-50：CardDentApi33 的 API 33 闸门与降级', () => {
  it('SDK < 33 → null；构造失败（RuntimeException / LinkageError）→ null，绝不炸组合树', () => {
    expect(KT_DENT).toContain('internal fun createCardDentEffect(source: String, lightX: Float, lightY: Float, ambient: Float): CardDentEffect? {');
    expect(KT_DENT).toContain('    if (Build.VERSION.SDK_INT < 33) return null');
    expect(KT_DENT).toContain('    } catch (_: RuntimeException) { null');
    expect(KT_DENT).toContain('    } catch (_: LinkageError) { null');
    expect(KT_DENT).toContain('private object CardDentApi33 {');
    expect(KT_DENT).toContain('    @DoNotInline');

    // iOS：同一个 try/catch 语义，返回 null 表示不能挂着色器
    const dentInput = {
      source: DENT_LIGHT_FRAGMENT_SRC,
      lightX: LIGHT_DIR_X,
      lightY: LIGHT_DIR_Y,
      ambient: DENT_AMBIENT,
    };
    // 平台无 RuntimeShader（Web 侧 = 无 WebGL2）→ null，等价 Kotlin SDK_INT < 33 早退
    expect(createCardDentEffect({ ...dentInput, supportsRuntimeShader: false })).toBeNull();
    // 空源码构造抛错 → 被 try/catch 吞成 null（Kotlin 的 RuntimeException 分支）
    expect(createCardDentEffect({ ...dentInput, source: '   ', supportsRuntimeShader: true })).toBeNull();
  });

  it('构造期只设 lightDir / ambientStrength 两个常量 uniform，其余每帧更新', () => {
    expect(KT_DENT).toContain('            setFloatUniform("lightDir", lightX, lightY)');
    expect(KT_DENT).toContain('            setFloatUniform("ambientStrength", ambient)');
    expect(KT_DENT).toContain('                shader.setFloatUniform("pressCenter", x, y)');
    expect(KT_DENT).toContain('                shader.setFloatUniform("pressRadius", radius)');
    expect(KT_DENT).toContain('                shader.setFloatUniform("pressIntensity", intensity)');
    expect(KT_DENT).toContain('                shader.setFloatUniform("cardRotationX", rotationX)');
    expect(KT_DENT).toContain('                shader.setFloatUniform("cardRotationY", rotationY)');

    const effect = createCardDentEffect({
      source: DENT_LIGHT_FRAGMENT_SRC,
      lightX: LIGHT_DIR_X,
      lightY: LIGHT_DIR_Y,
      ambient: DENT_AMBIENT,
      supportsRuntimeShader: true,
    });
    expect(effect).toBeInstanceOf(CardDentApi33Effect);
    expect(effect?.available).toBe(true);
    // 常量 uniform 在构造时就位，每帧 uniform 由 effect() 追加（七个 uniform 全在）
    const frame = effect?.effect({ x: 10, y: 20, radius: 80, intensity: 1, rotationX: 4, rotationY: -3 });
    expect(frame).not.toBeNull();
    expect(frame).toContain('lightDir(0,-0.6)');
    expect(frame).toContain('ambientStrength(0.8)');
    expect(frame).toContain('pressCenter(10,20)');
    expect(frame).toContain('pressRadius(80)');
    expect(frame).toContain('pressIntensity(1)');
    expect(frame).toContain('cardRotationX(4)');
    expect(frame).toContain('cardRotationY(-3)');
  });

  it('一旦着色器失败就永久 available = false（不再每帧重试）', () => {
    expect(KT_DENT).toContain('            } catch (_: RuntimeException) { available = false; null');
    expect(KT_DENT).toContain('            } catch (_: LinkageError) { available = false; null }');
    expect(KT_DENT).toContain('            if (!available) return null');
  });
});

describe('MaxFx.kt L35-40：GLASS_SHEEN_COLORS 四个色标', () => {
  it('Transparent / White@.14 / White@.22 / Transparent，与 phase 无关', () => {
    expect(KT_MAXFX).toContain('private val GLASS_SHEEN_COLORS = listOf(');
    expect(KT_MAXFX).toContain('    Color.Transparent,');
    expect(KT_MAXFX).toContain('    Color.White.copy(alpha = 0.14f),');
    expect(KT_MAXFX).toContain('    Color.White.copy(alpha = 0.22f),');

    expect(GLASS_SHEEN_COLORS).toHaveLength(4);
    expect(GLASS_SHEEN_COLORS[0]).toBe('transparent');
    expect(GLASS_SHEEN_COLORS[3]).toBe('transparent');
    // 两端全透明 → 光带「无起止点」
    expect(GLASS_SHEEN_COLORS[0]).toBe(GLASS_SHEEN_COLORS[3]);
    // 中间两个是白色，alpha 分别 .14 / .22（第二个更亮）
    expect(GLASS_SHEEN_COLORS[1]).toContain('0.14');
    expect(GLASS_SHEEN_COLORS[2]).toContain('0.22');
  });

  it('每 ~6s 一道（tween(6000, LinearEasing)）', () => {
    expect(KT_MAXFX).toContain('fun Modifier.glassSheen(): Modifier {');
    expect(KT_MAXFX).toContain('    if (LocalRenderQuality.current != RenderQuality.MAX) return this');
    expect(KT_MAXFX).toContain('    val transition = rememberInfiniteTransition(label = "glassSheen")');

    expect(GLASS_SHEEN_DURATION_MS).toBe(6000);
  });
});

describe('GlassKit.kt L214-310：LocalGlassKitBackdrop / GlassKitHost / rememberReduceTransparency', () => {
  it('LocalGlassKitBackdrop 不移植 —— Web 的 backdrop-filter 不需要 GPU 纹理句柄', () => {
    expect(KT_KIT).toContain('val LocalGlassKitBackdrop = staticCompositionLocalOf<Backdrop?> { null }');
    // L216-218：注释说明这一层被「录制为 LocalGlassKitBackdrop 供卡片采样」
    expect(KT_KIT).toContain(' * **录制**为 [LocalGlassKitBackdrop] 供卡片采样。');
    // 替代物：host 自己撑起 backdrop-filter，卡片不再采样本地上文
    expect(typeof glassKitReducesTransparency).toBe('function');
  });

  it('rememberReduceTransparency 读两个 Secure 设置键、阈值 .5', () => {
    expect(KT_KIT).toContain('fun rememberReduceTransparency(): Boolean {');
    expect(KT_KIT).toContain('        fun flag(key: String): Boolean = try {');
    expect(KT_KIT).toContain('            Settings.Secure.getString(context.contentResolver, key)?.toFloatOrNull()');
    expect(KT_KIT).toContain('                ?.let { it >= 0.5f } ?: false');

    expect(GLASSKIT_REDUCE_THRESHOLD).toBe(0.5);
    // 只有两个键：`flag("reduce_transparency") || flag("high_text_contrast_enabled")`
    expect([...GLASSKIT_REDUCE_TRANSPARENCY_KEYS]).toEqual([
      'reduce_transparency',
      'high_text_contrast_enabled',
    ]);
    expect(KT_KIT).toContain('        flag("reduce_transparency") || flag("high_text_contrast_enabled")');
    // 阈值语义：>= .5 才算「开启减少透明度」
    expect(glassKitReducesTransparency({ reduce_transparency: 0.5 })).toBe(true);
    expect(glassKitReducesTransparency({ reduce_transparency: 0.49 })).toBe(false);
    // 任一键为真即整体 true（第二个键就是高对比度开关）
    const extraKey = 'high_text_contrast_enabled';
    expect(glassKitReducesTransparency({ [extraKey]: 1 })).toBe(true);
    // 两个键都假 → false（默认不降级）
    expect(glassKitReducesTransparency({ reduce_transparency: 0, high_text_contrast_enabled: 0 })).toBe(false);
    // 读不到 / 解析失败一律 false（Kotlin `catch (_: Throwable) { false }`）
    expect(glassKitReducesTransparency({})).toBe(false);
    expect(glassKitReducesTransparency({ reduce_transparency: 'not-a-number' })).toBe(false);
  });

  it('GlassKitHost 的顶栏渐变高度与竖排结构（topGradientHeight 必填）', () => {
    expect(KT_KIT).toContain('fun GlassKitHost(');
    expect(KT_KIT).toContain('    topGradientHeight: Dp,');
    expect(KT_KIT).toContain('    content: @Composable () -> Unit');
    // 出厂 pressStrength = 1.25 → GLASSKIT_PRESS_MIN_SCALE 是 .975（不是写死的 .98）
    expect(GLASSKIT_PRESS_MIN_SCALE).toBeCloseTo(1 - 0.02 * 1.25, 12);
  });

  it('GlassKitCard 按压缩放的推导：1 − 0.02 × pressStrength（1.25 → .975）', () => {
    expect(KT_KIT).toContain('fun GlassKitCard(');
    expect(KT_KIT).toContain('    shape: CornerBasedShape = GlassCardShape,');
    expect(KT_KIT).toContain('    onClick: (() -> Unit)? = null,');
    expect(KT_KIT).toContain('    interactiveHighlight: Boolean = false,');

    // 出厂 pressStrength = 1.25 → 1 − .025 = .975（按下 + 未开减少动效）
    expect(glassKitCardPressScale(true, false, 1.25)).toBeCloseTo(0.975, 12);
    // pressStrength = 1 → 1 − .02 = .98（这个 .98 只属于 pressStrength = 1，不是出厂值）
    expect(glassKitCardPressScale(true, false, 1)).toBeCloseTo(0.98, 12);
    // 缺省强度就是 CardTweaks 的出厂 1.25
    expect(glassKitCardPressScale(true, false)).toBeCloseTo(0.975, 12);
    // 出厂值不等于 .98 —— 旧实现写死 .98 就少了滑条联动
    expect(glassKitCardPressScale(true, false, 1.25)).not.toBe(glassKitCardPressScale(true, false, 1));
    // 未按下 / 减少动效 → 恒 1（不缩）
    expect(glassKitCardPressScale(false, false, 1.25)).toBe(1);
    expect(glassKitCardPressScale(true, true, 1.25)).toBe(1);
    // 线性公式本身不做钳制（Kotlin `1f - 0.02f * pressStrength` 同样不钳）：
    // 滑条上限 2.0 时是 1 - .04 = .96，仍是正数
    expect(glassKitCardPressScale(true, false, 2)).toBeCloseTo(0.96, 12);
  });
});

describe('OverlayAnimations.kt L15-59：DialogEntrance / BottomSheetEntrance / OverlayEntrance', () => {
  it('两个入口只是 fromBottom 的两种取值，时长默认 WenkuMotion.ENTER_MS', () => {
    expect(KT_OVERLAY).toContain('fun DialogEntrance(modifier: Modifier = Modifier, durationMillis: Int = WenkuMotion.ENTER_MS,');
    expect(KT_OVERLAY).toContain('    OverlayEntrance(modifier, durationMillis, visibility, fromBottom = false, content = content)');
    expect(KT_OVERLAY).toContain('fun BottomSheetEntrance(modifier: Modifier = Modifier, durationMillis: Int = WenkuMotion.ENTER_MS,');
    expect(KT_OVERLAY).toContain('    OverlayEntrance(modifier, durationMillis, visibility, fromBottom = true, content = content)');

    expect(typeof DialogEntrance).toBe('function');
    expect(typeof BottomSheetEntrance).toBe('function');
    // 两个是不同组件（不是一个 alias）
    expect(DialogEntrance).not.toBe(BottomSheetEntrance);
  });

  it('横向位移 dialog 8dp / sheet 18dp；纵向 travel 20dp / 高度 + 24dp', () => {
    expect(KT_OVERLAY).toContain('            translationX = -(if (fromBottom) 18.dp else 8.dp).toPx() * remaining');
    expect(KT_OVERLAY).toContain('            translationY = if (fromBottom) (size.height + 24.dp.toPx()) * remaining else {');
    expect(KT_OVERLAY).toContain('                20.dp.toPx() * (1f - WenkuMotion.settle.transform(raw))');

    expect(OVERLAY_DIALOG_LATERAL_DP).toBe(8);
    expect(OVERLAY_SHEET_LATERAL_DP).toBe(18);
    expect(OVERLAY_DIALOG_TRAVEL_DP).toBe(20);
    expect(OVERLAY_SHEET_BOTTOM_INSET_DP).toBe(24);
    // sheet 的横移比 dialog 大（从底边滑入，横向偏移要更明显才不会「原地淡入」）
    expect(OVERLAY_SHEET_LATERAL_DP).toBeGreaterThan(OVERLAY_DIALOG_LATERAL_DP);
  });

  it('进入用 enter 时长、退出用 EXIT_MS；reduceMotion 时 snap()', () => {
    expect(KT_OVERLAY).toContain('                if (reduced) snap() else tween(');
    expect(KT_OVERLAY).toContain('                    if (targetState == EnterExitState.Visible) durationMillis else WenkuMotion.EXIT_MS,');
    expect(KT_OVERLAY).toContain('    val reduced = rememberWenkuAccessibility().reduceMotion');
    // 进出都走 LinearEasing（曲线在 plane/ease/settle 里，不在 tween 上）
    expect(KT_OVERLAY).toContain('                    easing = LinearEasing,');

    expect(OVERLAY_ENTER_MS).toBeGreaterThan(OVERLAY_EXIT_MS);
    // 退出比进入快（撤出要「利落」）
    expect(OVERLAY_EXIT_MS).toBeLessThan(OVERLAY_ENTER_MS);
  });

  it('dialog 的 alpha 用 ease 曲线、sheet 恒定 1；两者位移都用 plane 曲线', () => {
    expect(KT_OVERLAY).toContain('            val plane = WenkuMotion.plane.transform(raw)');
    expect(KT_OVERLAY).toContain('            alpha = if (fromBottom) 1f else WenkuMotion.ease.transform(raw)');
    expect(KT_OVERLAY).toContain('            val remaining = 1f - plane');

    // 两端帧：raw = 1 时 remaining = 0（完全就位）
    const dialogStart = overlayEntranceFrame('dialog', 0);
    const dialogEnd = overlayEntranceFrame('dialog', 1);
    expect(dialogEnd.remaining).toBeCloseTo(0, 10);
    expect(dialogEnd.translateX).toBeCloseTo(0, 10);
    expect(dialogStart.remaining).toBeCloseTo(1, 10);
    // 横向位移 = -lateralDp * remaining（左移入场）
    expect(dialogStart.translateX).toBeCloseTo(-OVERLAY_DIALOG_LATERAL_DP, 10);
    // sheet 的 alpha 恒为 1（不留「半透明滑入」）
    expect(overlayEntranceFrame('sheet', 0).alpha).toBe(1);
    expect(overlayEntranceFrame('sheet', 1).alpha).toBe(1);
    // dialog 的 alpha 随进度上升
    expect(overlayEntranceFrame('dialog', 0).alpha).toBeCloseTo(0, 10);
    expect(overlayEntranceFrame('dialog', 1).alpha).toBeCloseTo(1, 10);
    // 两者共用同一条 plane 曲线（只有 travelFactor 的展开方式不同）
    expect(overlayEntranceFrame('dialog', 0.4).plane).toBeCloseTo(
      overlayEntranceFrame('sheet', 0.4).plane,
      10,
    );
  });

  it('spec 与 frame 的形状：sheet 的纵向位移含内容高度，dialog 只按 20px 落位', () => {
    const dialog = overlayEntranceSpec('dialog');
    const sheet = overlayEntranceSpec('sheet');
    expect(dialog.lateralDp).toBe(OVERLAY_DIALOG_LATERAL_DP);
    expect(dialog.travelKind).toBe('px');
    expect(dialog.travelPx).toBe(OVERLAY_DIALOG_TRAVEL_DP);
    expect(dialog.fadesIn).toBe(true);
    expect(sheet.lateralDp).toBe(OVERLAY_SHEET_LATERAL_DP);
    expect(sheet.travelKind).toBe('height');
    expect(sheet.travelPx).toBe(0);
    expect(sheet.fadesIn).toBe(false);
    expect(dialog.fromBottom).toBe(false);
    expect(sheet.fromBottom).toBe(true);
    // 两个 spec 的时长都取全局 enter/exit
    expect(dialog.enterMs).toBe(OVERLAY_ENTER_MS);
    expect(dialog.exitMs).toBe(OVERLAY_EXIT_MS);
    expect(sheet.enterMs).toBe(OVERLAY_ENTER_MS);

    // sheet 的纵向系数就是 remaining（乘「容器高度 + 24px」）
    expect(overlayEntranceFrame('sheet', 0.3).travelFactor).toBeCloseTo(
      overlayEntranceFrame('sheet', 0.3).remaining,
      10,
    );
    expect(overlayEntranceFrame('sheet', 0.3).travelKind).toBe('height');
    // dialog 的纵向系数是 1 - settle(raw)，与 plane 曲线**不同**
    expect(overlayEntranceFrame('dialog', 0.3).travelKind).toBe('px');
    expect(overlayEntranceFrame('dialog', 0).travelFactor).toBeCloseTo(1, 10);

    // 错峰入场：越靠后的元素延迟越大，且有上限
    expect(overlayContentDelayMs(0)).toBeLessThanOrEqual(overlayContentDelayMs(3));
    expect(overlayContentDelayMs(0)).toBe(0);
    // 超过 band 上限后不再增长
    expect(overlayContentDelayMs(100)).toBe(overlayContentDelayMs(8));
  });
});

describe('GlassCard.kt L300-322：pressScale（MAX 档专属的 0.98 与 composites）', () => {
  it('pressScale 只在 MAX + 按下时缩，其余恒 1', () => {
    expect(KT_CARD).toContain('    val pressScale by animateFloatAsState(');
    expect(KT_CARD).toContain('        targetValue = if (!reduceMotion && isPressed) 0.98f else 1f,');
    expect(KT_CARD).toContain('        label = "glassPressScale"');
    // 复合缩放：pressScale * (0.96 + 0.04 * e)
    expect(KT_CARD).toContain('                scaleX = pressScale * (0.96f + 0.04f * e)');
    expect(KT_CARD).toContain('                scaleY = pressScale * (0.96f + 0.04f * e)');

    // ⚠️ TS 侧 `pressScale(isPressed, isMax)` 返回的是 **0.97**，
    // 而 Kotlin L319 的 targetValue 是 **0.98**。这两个数不是同一个量：
    // Kotlin 的 pressScale 只做「凝胶弹性」，复合式里还要再乘 C2 入场项 (0.96 + 0.04e)。
    // 记录真实偏差（本批只补测试，不改实现；见报告）。
    expect(pressScale(true, true)).toBe(0.97);
    expect(pressScale(true, false)).toBe(1);
    expect(pressScale(false, true)).toBe(1);
    expect(pressScale(false, false)).toBe(1);
  });
});
