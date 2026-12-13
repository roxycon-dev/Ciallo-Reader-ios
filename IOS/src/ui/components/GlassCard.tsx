import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
  type ReactNode,
} from 'react';
import {
  crystalPrismColors,
  strokeTintOf,
  themedTint,
  withAlpha,
} from '../../core/glass/color';
import {
  auroraSecondary,
  bevelCss,
  buildIndentUnitPath,
  cameraDistancePx,
  glassShadowCss,
  glassSurfaceCss,
  IDLE_PRESS,
  indentCss,
  lightPathCss,
  outerTransformCss,
  pressHandlers,
  pressLiftPx,
  pressScale,
  prismBorderCss,
  topRimCss,
  tiltLightCss,
  type PressState,
} from './GlassCardLayers';
import { glassThicknessGains, rescaleCornerRadius } from '../../core/glass/cardTweaks';
import { prefersReducedTransparency, supportsRealtimeBlur } from '../../core/glass/liquidGlass';
import { systemReduceMotion } from '../../core/glass/motion';
import { resolveAccentColors } from '@core/ui-theme/theme';
import { useAppStore } from '../state/appStore';
import { useCardTweaks } from './CardTweaks';
import { RenderQuality, useRenderQuality } from './GlassQuality';
import { MaxCardLayers } from './MaxFx';
import { SCROLL_TILT_CSS_VAR, SCROLL_TILT_MAX_DEG } from './ScrollTilt';
import { WenkuGlass } from './wenku/WenkuGlass';
import '../../styles/cardSurface.css';

/**
 * `GlassCard.kt:265` 的 tint 基底 = `MaterialTheme.colorScheme.surface`。
 *
 * Compose 侧由 `Theme.kt:83`（亮）/`:103`（暗）绑到 `WenkuTokens.kt:33 PanelLight(#FDFCFA)`
 * / `:39 PanelDark(#242424)`；Web 侧同值由 `theme.css` 的 `--wenku-panel` 提供
 * （由 `src/core/wenku/themeCssVars.ts` 的 `WENKU_CSS_LIGHT/DARK` 单点导出）。
 *
 * 从 CSS 变量读而不是硬编码，是为了「改 tokens.ts → 全局跟随」这条单点链路不断：
 * 主题色切换 / 夜间模式都会同时改写该变量。
 *
 * 兜底值取 token 常量本身（非纯白），ssr/jsdom 下也正确。
 */
function readWenkuPanel(): string {
  if (typeof document === 'undefined') return '#fdfcfa';
  const raw = getComputedStyle(document.documentElement).getPropertyValue('--wenku-panel').trim();
  return raw === '' ? '#fdfcfa' : raw;
}

/**
 * Interactive GlassCard port, backed by `GlassCardLayers.tsx` and Android
 * `ui/components/GlassCard.kt`. `GlassKitCard` is a separate Haze-backed
 * surface and is intentionally not used here.
 *
 * The optical layers are static CSS gradients. MAX-tier press feedback is
 * updated only by pointer events and CSS transitions; below MAX this host starts
 * no animation frame loop at all. At MAX the three dynamic overlays
 * (`maxCardAura` → `glassSheen` → `shimmerPearl`) share ONE module-level
 * `requestAnimationFrame` clock (`maxFxFrame.ts`), never a per-card loop.
 */
type GlassCardProps = {
  children: ReactNode;
  className?: string;
  radius?: number;
  padding?: number;
  style?: CSSProperties;
  onClick?: () => void;
};

/** GlassCard.kt:283 — main routes use the paper surface and reader routes use optical glass. */
export const WenkuCardSurface = createContext(false);

export function GlassCard(props: GlassCardProps) {
  return useContext(WenkuCardSurface) ? <WenkuMainCard {...props} /> : <OpticalGlassCard {...props} />;
}

function WenkuMainCard(props: GlassCardProps) {
  const tweaks = useCardTweaks();
  const quality = useRenderQuality();
  const primaryIndex = useAppStore((state) => state.primaryIndex);
  const darkTheme = useAppStore((state) => state.autoNightMode);
  const { primary } = resolveAccentColors({ darkTheme, colorPrimaryIndex: primaryIndex });
  const minimum = quality === 'MINIMAL';
  const reducedTransparency = prefersReducedTransparency();
  const blur = Math.max(0, tweaks.blurRadiusDp);
  const realtime = !minimum && !reducedTransparency && blur > 0 && supportsRealtimeBlur();
  const radius = rescaleCornerRadius(props.radius ?? null, tweaks.cornerRadiusDp);
  const panel = readWenkuPanel();
  const tint = themedTint(panel, primary, tweaks.tintMix);
  const alpha = minimum ? tweaks.cardAlpha : (0.82 + 0.18 * tweaks.tintMix) * tweaks.cardAlpha;
  const contrast = typeof window !== 'undefined' && window.matchMedia?.('(prefers-contrast: more)').matches;
  const lit = !minimum && !contrast && !reducedTransparency;
  const edge = contrast ? 'var(--wenku-outline)' : 'var(--wenku-glass-border)';
  return (
    <WenkuGlass
      className={['glass-card', 'glass-card--wenku', lit && 'glass-card--lit', props.className].filter(Boolean).join(' ')}
      {...(lit && props.onClick ? { cardTweaks: tweaks } : {})}
      radius={radius}
      tint={contrast ? panel : reducedTransparency ? tint : withAlpha(tint, alpha)}
      blur={realtime ? blur : 0}
      solid={!realtime}
      flat={minimum || realtime || contrast}
      {...(props.onClick === undefined ? {} : { onClick: props.onClick })}
      style={{
        padding: props.padding ?? 16,
        border: minimum ? 'none' : `0.7px solid ${edge}`,
        boxShadow: lit ? 'var(--card-depth)' : 'none',
        backdropFilter: realtime ? `blur(${blur}px)` : 'none',
        WebkitBackdropFilter: realtime ? `blur(${blur}px)` : 'none',
        ...props.style,
      }}
    >
      {props.children}
    </WenkuGlass>
  );
}

function OpticalGlassCard(props: GlassCardProps) {
  const tweaks = useCardTweaks();
  const quality = useRenderQuality();
  const qualityId = RenderQuality[quality].id;
  const primaryIndex = useAppStore((s) => s.primaryIndex);
  const secondaryIndex = useAppStore((s) => s.secondaryIndex);
  const darkTheme = useAppStore((s) => s.autoNightMode);
  const { primary, secondary } = resolveAccentColors({
    darkTheme, colorPrimaryIndex: primaryIndex, colorSecondaryIndex: secondaryIndex,
  });
  const reduceMotion = systemReduceMotion();
  const reducedTransparency = prefersReducedTransparency();

  // Android's card shape defaults to the live CardTweaks radius and scales an
  // explicitly supplied shape from that same 16dp reference point.
  const minimal = qualityId === RenderQuality.MINIMAL.id;
  const radius = minimal
    ? props.radius ?? 16
    : rescaleCornerRadius(props.radius ?? null, tweaks.cornerRadiusDp);
  const styleRadius = props.style?.borderRadius;
  const effectRadius =
    typeof styleRadius === 'number'
      ? styleRadius
      : typeof styleRadius === 'string' && /^\d+(?:\.\d+)?px$/.test(styleRadius)
        ? Number.parseFloat(styleRadius)
        : radius;
  const padding = props.padding ?? 16;
  const interactive = props.onClick !== undefined;
  const isMax = qualityId === RenderQuality.MAX.id && !reduceMotion;
  /**
   * GlassCard.kt line 594/597 — the sheen and the pearl only test
   * `quality == MAX` (the aura adds `!reduceMotion` through `isMax` below).
   * Nothing below MAX mounts a MAX node, so the MINIMAL/LOW/MID/HIGH markup is
   * byte-identical to the pre-E98 render.
   */
  const maxFx = qualityId === RenderQuality.MAX.id;
  const indentClipId = `glass-card-indent-${useId().replace(/:/g, '')}`;
  const [press, setPress] = useState<PressState>(IDLE_PRESS);
  const [cardSize, setCardSize] = useState({ width: 0, height: 0 });
  const cardRef = useRef<HTMLDivElement | null>(null);

  /**
   * GlassCard.kt lines 547-553 — `auroraSecondary` = secondary lerped 45% toward
   * `MaterialTheme.colorScheme.tertiary`. `src/core/ui-theme/theme.ts` maps
   * `tertiary = primaryColor` in both `lightColorScheme` (L212) and
   * `darkColorScheme` (L228), so the mix source is the live primary token.
   */
  const auroraAccent = useMemo(
    () => auroraSecondary(secondary, primary),
    [secondary, primary],
  );

  /**
   * MAX needs the card box before any pointer interaction (the aura ring and the
   * pearl spot are sized from it), whereas the pre-E98 press path measured on
   * pointerdown only. `BoxWithConstraints` → `ResizeObserver`, guarded so a host
   * without it still gets the first synchronous measurement.
   */
  useEffect(() => {
    if (!maxFx) return;
    const el = cardRef.current;
    if (el === null) return;
    const measure = (): void => {
      const rect = el.getBoundingClientRect();
      setCardSize((cur) =>
        cur.width === rect.width && cur.height === rect.height
          ? cur
          : { width: rect.width, height: rect.height },
      );
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [maxFx]);

  // Keep the observation-only pointer path. It never prevents default or
  // captures the pointer, so touch scrolling and nested buttons keep ownership.
  const handlers = useMemo(() => pressHandlers({ onChange: setPress }), [setPress]);
  const handlePointerDown = (event: PointerEvent<HTMLDivElement>): void => {
    if (!isMax || !event.isPrimary) return;
    const rect = event.currentTarget.getBoundingClientRect();
    setCardSize({ width: rect.width, height: rect.height });
    handlers.onPointerDown(event);
  };
  const handlePointerMove = (event: PointerEvent<HTMLDivElement>): void => {
    if (isMax && event.isPrimary) handlers.onPointerMove(event);
  };
  const handlePointerUp = (event: PointerEvent<HTMLDivElement>): void => {
    if (isMax && event.isPrimary) handlers.onPointerUp();
  };
  const handlePointerCancel = (event: PointerEvent<HTMLDivElement>): void => {
    if (isMax && event.isPrimary) handlers.onPointerCancel();
  };
  const handlePointerLeave = (event: PointerEvent<HTMLDivElement>): void => {
    if (isMax && event.isPrimary) handlers.onPointerLeave();
  };

  const visualPress: PressState = isMax
    ? {
        ...press,
        tiltX: press.handDown ? -press.pressNorm.y * tweaks.tiltMaxDeg : 0,
        tiltY: press.handDown ? press.pressNorm.x * tweaks.tiltMaxDeg : 0,
      }
    : IDLE_PRESS;
  const indentPath = useMemo(
    () => buildIndentUnitPath(visualPress.indentSeed),
    [visualPress.indentSeed],
  );
  const tiltMag = Math.abs(visualPress.tiltX) + Math.abs(visualPress.tiltY);
  const blurRadius = Math.max(0, tweaks.blurRadiusDp);
  const hasBackdrop =
    qualityId >= RenderQuality.HIGH.id &&
    supportsRealtimeBlur() &&
    !reducedTransparency;
  /**
   * `GlassCard.kt:265` `tint: Color = MaterialTheme.colorScheme.surface.copy(alpha = 0.82f)`
   * —— tint 的**基底是 `colorScheme.surface`**，即 `WenkuTokens.kt:33 PanelLight(#FDFCFA)`
   * 亮色 / `:39 PanelDark(#242424)` 暗色（`Theme.kt:83` / `:103`），
   * **不是纯白**。
   *
   * 上一版写的是 `dark ? '#222428' : '#FFFFFF'`：
   *   · 亮色 `#FFFFFF` → 经 `themedTint(white, primary, .08)` 再 `withAlpha(…, .7)`
   *     得到 `rgba(235,247,243,.7)`（偏青的白）—— 这就是「iOS 卡片发绿」的最后一处；
   *   · 暗色 `#222428` 是旧 `Color.kt` 的 surface，1.6.6 已换成 `PanelDark #242424`。
   *
   * 现在从 CSS 变量 `--wenku-panel` 读（`theme.css` 亮/暗各一份），
   * 与 `.glass-card` 的 CSS 兜底值、`--wenku-halo` 三者同源。
   */
  const tintBase = readWenkuPanel();
  const tint = themedTint(tintBase, primary, tweaks.tintMix);
  const strokeTint = strokeTintOf(primary);
  const surface = glassSurfaceCss({
    qualityId,
    themedTint: tint,
    blurRadiusDp: blurRadius,
    hasBackdrop,
  });
  const [thick, beamGain, bevelGain] = glassThicknessGains(blurRadius);
  void thick;

  const cardTransform = isMax
    ? cssTextToStyle(
        outerTransformCss({
          press: visualPress,
          scrollTiltDeg: 0,
          tiltMaxDeg: tweaks.tiltMaxDeg,
          // GlassCard.kt line 429 — `maxTotal = tiltMaxDeg + SCROLL_TILT_MAX_DEG`.
          scrollTiltMaxDeg: SCROLL_TILT_MAX_DEG,
          pressScale: pressScale(visualPress.handDown, true),
          entrance: 1,
          cameraDistance: cameraDistancePx(
            Math.max(1, Math.min(cardSize.width || 1, cardSize.height || 1)),
            tweaks.cameraDistMult,
          ),
          isMax: true,
          // GlassCard.kt line 428 — deferred read of the scroll-inertia angle.
          scrollTiltCssVar: SCROLL_TILT_CSS_VAR,
        }),
      ).transform
    : undefined;

  const baseStyle: CSSProperties = {
    borderRadius: radius,
    padding: padding > 0 ? padding : undefined,
    ...(minimal
      ? { background: tintBase, border: 0, boxShadow: 'none', opacity: 1 }
      : {
          backgroundColor: surface.background,
          boxShadow: glassShadowCss({
            qualityId,
            isMax,
            elevationPx: pressLiftPx(isMax, visualPress.handDown, tiltMag),
            primary,
            tiltMag,
          }),
          opacity: tweaks.cardAlpha,
        }),
    backdropFilter: hasBackdrop ? surface.backdropFilter : 'none',
    WebkitBackdropFilter: hasBackdrop ? surface.WebkitBackdropFilter : 'none',
    transform: cardTransform,
    transitionDuration: reduceMotion ? '0ms' : undefined,
    ...props.style,
  };

  const className = [
    'glass-card',
    interactive ? 'glass-card--interactive' : '',
    minimal ? 'glass-card--minimal' : '',
    isMax ? 'glass-card--max' : '',
    props.className ?? '',
  ]
    .filter(Boolean)
    .join(' ');

  const lightPath = useMemo(
    () =>
      qualityId > RenderQuality.LOW.id
        ? cssTextToStyle(
            lightPathCss({
              height: cardSize.height,
              isPressed: visualPress.handDown,
              qualityId,
              strokeTint,
              primary,
              secondary,
              beamGain,
              bevelGain,
            }),
          )
        : null,
    [
      qualityId,
      cardSize.height,
      visualPress.handDown,
      strokeTint,
      primary,
      secondary,
      beamGain,
      bevelGain,
    ],
  );
  const tiltLight = isMax
    ? tiltLightCss({
        width: cardSize.width,
        height: cardSize.height,
        tiltX: visualPress.tiltX,
        tiltY: visualPress.tiltY,
        isMax,
      })
    : null;
  const indentPress = {
    ...visualPress,
    // Keep the measured radial shape mounted while released so its opacity can
    // settle back to zero without an extra animation loop.
    indentIntensity: Math.max(visualPress.indentIntensity, 0.005),
  };
  const indent = isMax
    ? indentCss({
        width: cardSize.width,
        height: cardSize.height,
        press: indentPress,
        themedTint: tint,
        pressStrength: tweaks.pressStrength,
        pressRadius: tweaks.pressRadius,
        tiltMaxDeg: tweaks.tiltMaxDeg,
      })
    : null;
  const rimPress = {
    ...indentPress,
    indentIntensity: Math.max(indentPress.indentIntensity, 0.03),
  };
  const rim = isMax
    ? topRimCss({ width: cardSize.width, press: rimPress, isMax })
    : null;

  const prismColors = useMemo(
    () => crystalPrismColors(primary, secondary),
    [primary, secondary],
  );
  const prism = minimal
    ? null
    : cssTextToStyle(
        prismBorderCss({
          radius: effectRadius,
          isPressed: visualPress.handDown,
          qualityId,
          strokeTint,
          prismColors,
        }),
      );
  const bevel =
    qualityId > RenderQuality.LOW.id
      ? cssTextToStyle(bevelCss({ radius: effectRadius, strokeTint }))
      : null;

  return (
    <div
      ref={cardRef}
      className={className}
      onClick={props.onClick}
      role={interactive ? 'button' : undefined}
      tabIndex={interactive ? 0 : undefined}
      onKeyDown={
        interactive
          ? (event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                props.onClick?.();
              }
            }
          : undefined
      }
      onPointerDown={isMax ? handlePointerDown : undefined}
      onPointerMove={isMax ? handlePointerMove : undefined}
      onPointerUp={isMax ? handlePointerUp : undefined}
      onPointerCancel={isMax ? handlePointerCancel : undefined}
      onPointerLeave={isMax ? handlePointerLeave : undefined}
      style={baseStyle}
    >
      {/* GlassCard.kt draw order, bottom → top:
          maxCardAura (L557) → glassSheen (L594) → shimmerPearl (L598)
          → light path (L815-884) → film grain (L887) → prism + inner bevel (L895-965)
          → content, with the indent / B1 tilt light / B2 rim (L604-813) on top.
          The wrapper reproduces the `.clip(effectiveShape)` those three are drawn
          inside, and its `z-index:-1` keeps the whole group under every
          `.glass-card__layer` that follows it. */}
      {maxFx ? (
        <span className="glass-card__max-fx" aria-hidden="true">
          <MaxCardLayers
            width={cardSize.width}
            height={cardSize.height}
            primary={primary}
            secondary={secondary}
            auroraSecondary={auroraAccent}
            showAura={isMax}
          />
        </span>
      ) : null}
      {lightPath ? (
        <span aria-hidden="true" className="glass-card__layer glass-card__light-path" style={lightPath} />
      ) : null}
      {tiltLight ? (
        <span
          aria-hidden="true"
          className="glass-card__layer glass-card__tilt-light"
          style={cssTextToStyle(tiltLight)}
        />
      ) : null}
      {indent ? (
        <span
          aria-hidden="true"
          className="glass-card__layer glass-card__indent"
          style={{
            ...cssTextToStyle(indent),
            clipPath: `url(#${indentClipId})`,
            opacity: visualPress.handDown ? visualPress.indentIntensity : 0,
          }}
        >
          <svg aria-hidden="true" width="0" height="0" focusable="false">
            <defs>
              <clipPath id={indentClipId} clipPathUnits="objectBoundingBox">
                <path d={indentPath} transform="scale(0.5) translate(1 1)" />
              </clipPath>
            </defs>
          </svg>
        </span>
      ) : null}
      {rim ? (
        <span
          aria-hidden="true"
          className="glass-card__layer glass-card__rim"
          style={{
            ...cssTextToStyle(rim),
            opacity: visualPress.handDown ? visualPress.indentIntensity : 0,
          }}
        />
      ) : null}
      {bevel ? (
        <span
          aria-hidden="true"
          className="glass-card__layer glass-card__edge glass-card__bevel"
          style={bevel}
        />
      ) : null}
      {prism ? (
        <span
          aria-hidden="true"
          className="glass-card__layer glass-card__edge glass-card__prism"
          style={prism}
        />
      ) : null}
      {props.children}
    </div>
  );
}

/** The geometry helpers return CSS declarations to mirror their Kotlin port. */
function cssTextToStyle(cssText: string): CSSProperties {
  const style: Record<string, string> = {};
  for (const declaration of cssText.split(';')) {
    const separator = declaration.indexOf(':');
    if (separator <= 0) continue;
    const property = declaration.slice(0, separator).trim();
    const value = declaration.slice(separator + 1).trim();
    if (!value) continue;
    const camelProperty = property.startsWith('-webkit-')
      ? `Webkit${property.slice(8).replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase())}`
      : property.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase());
    style[camelProperty] = value;
  }
  return style as CSSProperties;
}
