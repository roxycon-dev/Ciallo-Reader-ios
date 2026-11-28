import { tr } from '@core/i18n';
import { useVisualAssets } from '@ui/lib/appVisualAssets';
import { useCallback, useEffect, useRef, useState } from 'react';
import { randomPosterStyle, randomSplashQuote } from '@core/mascot/splashQuotes';
import { useWenkuReducedMotion } from '@ui/components/wenku/WenkuGlass';
import { useAppStore } from '@ui/state/appStore';
import '../../styles/splash.css';

/**
 * Ported from Android `ui/SplashScreen.kt`（时序 / 动效开关逐值对齐原文）。
 *
 * Android reference behavior
 * ──────────────────────────
 *  L55-56  `scale = remember { Animatable(if (reduceMotion) 1f else 1.05f) }`
 *          `alpha = remember { Animatable(if (reduceMotion) 1f else 0f) }`
 *  L57-60  `R.array.splash_quotes`（100 条）→ `@core/mascot/splashQuotes` 的 `SPLASH_QUOTES`
 *  L61     `randomQuote = remember(splashQuotes) { splashQuotes.random() }`
 *  L67     `defaultPosterStyle = remember { (0..2).random() }`
 *  L97-112 缩放：`scale.animateTo(1.0f, tween(500))`；`reduceMotion` 时直接 `snapTo(1f)`
 *  L114-144 alpha：`tween(220)` 淡入 → `delay(400)` → `tween(180)` 淡出 → finish；
 *           `isPureMode` 立即 finish；`reduceMotion` 走 `snapTo(1f)` + `delay(400)` + finish
 *  L146-151 根 Box：`background(Color(0xFF0F141C))` + `clickableWithFeedback { safeOnSplashFinished() }`
 *  L146-231 全部画面（海报 / 底部 LOGO + 金句 / 「点击跳过」）都在 `if (!isPureMode)` 下
 *  L192-218 底部 `Column(padding(bottom 48, start 24, end 24))`：LOGO 168dp + Spacer(10) + 金句 13sp
 *  L220-227 「点击跳过」12sp White 0.5，bottom 16dp
 *
 * 已修正的偏差（对照 SplashScreen.kt 原文）
 * ──────────────────────────────────────
 *  F1 时序全套是编的：缩放 800ms（Kotlin tween(500)）、淡入 400ms（Kotlin tween(220)）、
 *     停留 900ms（Kotlin delay(400)）、淡出 350ms（Kotlin tween(180)）。
 *     整段因此从 1.65s 缩到 Kotlin 的 0.80s，与 Android 冷启动感知一致。
 *  F2 `reduceMotion`（系统「减少动态效果」）此前完全没读：Kotlin L55-56 / L97-124 在
 *     减少动效时直接 snap 到终态并只 delay(400)。现在接入
 *     `useWenkuReducedMotion()`（与 `rememberWenkuAccessibility().reduceMotion` 同义）。
 *  F3 金句与海报主题在**模块加载时**抽样一次（`const RANDOM_QUOTE`），
 *     Kotlin 是 `remember { … }`，即每次进入开屏重新抽一次。改为 `useState` 惰性初始化。
 *  F4 纯净模式下列仍会渲染海报 / LOGO / 金句 / 「点击跳过」（只是立刻跳走），
 *     闪一帧；Kotlin 把它们整段包在 `if (!isPureMode)` 里。已补齐。
 *
 *  REVIEW 2026-10-06
 *  F4 the hand-drawn LOGO (`R.drawable.splash_ciallo_logo`) had been replaced by a
 *     text span "Ciallo". Android draws **no** visible word there — the brand
 *     string lives only in `contentDescription = "Ciallo Reader"`. The real asset
 *     is shipped (`public/splash/splash_ciallo_logo.png`) and both call sites
 *     (144dp in-card, 168dp bottom) render it.
 *  F5 the in-card LOGO carried `scale(${scale})`. Kotlin only puts the zoom layer
 *     on the 168dp bottom LOGO (L186-189); the 144dp Surface LOGO (L300) is static.
 *  F6 `prefs.customSplashPosterUri` (L58, L140-178) — decoded before use; a decode
 *     failure falls back to the procedural poster.
 *  F11 `eslint-disable react-hooks/exhaustive-deps` removed (protocol §5): the
 *     `safeOnSplashFinished` latch now lives in refs, matching `isFinishedCalled`.
 */

// `R.array.splash_quotes` (res/values/splash_quotes.xml, 100 <item> entries)
// is NOT duplicated here: it lives in the pure-data module
// `src/core/mascot/splashQuotes.ts`, byte-identical to the Android resource and pinned
// by `tests/unit/splashQuotes.test.ts` (length + per-entry shape + SHA-256 + a live
// re-read of the XML). One copy means the 100 strings cannot drift apart.

/** SplashScreen.kt L105 `tween(durationMillis = 500)` —— 1.05 → 1.0 缩放. */
export const SPLASH_SCALE_MS = 500;
/** SplashScreen.kt L129 `tween(durationMillis = 220)` —— 淡入. */
export const SPLASH_FADE_IN_MS = 220;
/** SplashScreen.kt L130 `delay(400)` —— 海报停留（可点击随时跳过）. */
export const SPLASH_HOLD_MS = 400;
/** SplashScreen.kt L135 `tween(durationMillis = 180)` —— 淡出. */
export const SPLASH_FADE_OUT_MS = 180;
/** SplashScreen.kt L122 —— `reduceMotion` 分支的 `delay(400)`. */
export const SPLASH_REDUCED_HOLD_MS = 400;
/** SplashScreen.kt L149 `Color(0xFF0F141C)`. */
export const SPLASH_BACKGROUND = '#0F141C';

/** ProceduralArtisticPoster palette lookup — exact branch colors from SplashScreen.kt L269-273 */
function posterPalette(styleIndex: number): readonly [string, string, string, string] {
  if (styleIndex === 1) return ['#2A1E14', '#4A2C1A', '#14100C', 'rgba(255, 183, 77, 0.2)'];
  if (styleIndex === 2) return ['#101C2E', '#1B2F52', '#0A1020', 'rgba(127, 168, 255, 0.2)'];
  return ['#141923', '#1E2838', '#0D1118', 'rgba(127, 216, 200, 0.2)'];
}

/**
 * REVIEW 2026-10-06 — `R.drawable.splash_ciallo_logo`, copied byte-identical to
 * `public/splash/splash_ciallo_logo.png`. The port had substituted a text span
 * reading "Ciallo" for the hand-drawn LOGO, which is both a MISSING (the asset)
 * and an EXTRA (Android draws **no** visible word next to / instead of the mark —
 * the only text is `contentDescription = "Ciallo Reader"` on the Image itself).
 */
const LOGO_SRC = '/splash/splash_ciallo_logo.png';
const LOGO_ALT = 'Ciallo Reader';

/** SplashScreen.kt L304-323 — the in-Surface LOGO is 144dp and is NOT scaled. */
function InCardLogo() {
  return <img className="splash-logo-img" src={LOGO_SRC} alt={LOGO_ALT} />;
}

/** SplashScreen.kt L200-210 — the bottom LOGO is 168dp and carries the zoom layer. */
function BottomLogo(props: { scale: number }) {
  return (
    <img
      className="splash-logo-img splash-logo-img--lg"
      src={LOGO_SRC}
      alt={LOGO_ALT}
      style={{ transform: `scale(${props.scale})` }}
    />
  );
}

export function SplashPage() {
  const setRoute = useAppStore((s) => s.setRoute);
  const hasSeenOnboarding = useAppStore((s) => s.hasSeenOnboarding);
  const splashPureMode = useAppStore((s) => s.splashPureMode);
  /** Kotlin L54 `rememberWenkuAccessibility().reduceMotion`. */
  const reduceMotion = useWenkuReducedMotion();

  /**
   * SplashScreen.kt L58-67 — `prefs.customSplashPosterUri`: when a custom
   * poster is set and decodes, it replaces the procedural poster (Crop + the
   * scale zoom); decoding in flight holds a flat `0xFF0F141C` fill so the default
   * art never flashes. A decode failure falls back to the procedural poster.
   *
   * The web has no `content://` resolver, so the URI is used as-is (`<img src>`);
   * load success/failure is detected with the same onLoad/onError pair that
   * stands in for `BitmapFactory.decodeStream` returning null — the port's
   * `decodeSplashBitmap` decides on the IO thread (L68-78) what this probe
   * decides in the browser.
   */
  const { poster, ready: posterReady } = useVisualAssets();
  const customPosterUri = poster?.url ?? '';
  const [customPosterState, setCustomPosterState] = useState<'idle' | 'ok' | 'fail'>('idle');

  /**
   * Kotlin L172-174:
   *   `customBitmap != null`                                  → custom poster
   *   `else if (customPoster.isNullOrEmpty() || customDecodeFinished)` → procedural poster
   *   `else`                                                  → flat 0xFF0F141C fill
   * `state === 'fail'` plays the role of `customDecodeFinished && customBitmap == null`.
   */
  const showCustomPoster = customPosterState === 'ok';
  const showProceduralPoster =
    posterReady && customPosterState !== 'ok' && (customPosterUri === '' || customPosterState === 'fail');

  /**
   * L61 `randomQuote = remember(splashQuotes) { splashQuotes.random() }`
   * L67 `defaultPosterStyle = remember { (0..2).random() }`
   *
   * Both are sampled **once per entry into the splash screen**, so the lazy
   * `useState` initialisers below are the faithful translation: a render-body
   * `Math.random()` would resample on every re-render and make the quote flicker
   * during the fade-in.
   */
  const [randomQuote] = useState<string>(() => randomSplashQuote(Math.random));
  const [posterStyle] = useState<number>(() => randomPosterStyle(Math.random));
  const palette = posterPalette(posterStyle);

  // L55 `Animatable(if (reduceMotion) 1f else 1.05f)` → scale tween(500) → 1.0
  const [scale, setScale] = useState(1.05);
  // L56 `Animatable(if (reduceMotion) 1f else 0f)` → alpha 220 in / 400 hold / 180 out
  const [alpha, setAlpha] = useState(0);
  /**
   * L98-101 / L120-121 的 `snapTo(1f)`：减少动效时终态直接生效，不走补间。
   * 用派生值而不是「在 effect 里 setState」，既等价于 Compose 的 snap，
   * 也避免 effect 体内同步 setState 引发级联渲染。
   */
  const shownScale = reduceMotion ? 1 : scale;
  const shownAlpha = reduceMotion ? 1 : alpha;

  /**
   * Kotlin L85-95 `safeOnSplashFinished`: the `isFinishedCalled` latch plus the
   * `remember`ed lambda. The latch is a ref (not state — it must never re-render),
   * and `finish` is kept stable so the timer effect can read the *current*
   * `hasSeenOnboarding` without restarting. That mirrors Compose, where the
   * remembered lambda also closes over the latest composition state.
   */
  const finishedRef = useRef(false);
  const hasSeenOnboardingRef = useRef(hasSeenOnboarding);
  useEffect(() => {
    hasSeenOnboardingRef.current = hasSeenOnboarding;
  }, [hasSeenOnboarding]);
  const finish = useCallback((): void => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    setRoute(hasSeenOnboardingRef.current ? 'main' : 'onboarding');
  }, [setRoute]);

  // L97-112 `LaunchedEffect(reduceMotion)`: scale.animateTo(1.0f, tween(500))
  useEffect(() => {
    if (reduceMotion) return undefined;
    const start = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const t = Math.min((now - start) / SPLASH_SCALE_MS, 1);
      setScale(1.05 + (1.0 - 1.05) * t);
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [reduceMotion]);

  // L114-144 `LaunchedEffect(isPureMode, reduceMotion)`
  useEffect(() => {
    if (splashPureMode) {
      // 纯净模式：不显示任何开屏海报，直接进入软件
      finish();
      return undefined;
    }
    let cancelled = false;
    const timers: number[] = [];
    /**
     * 导航按**墙钟**计时，WebKit 挂起帧时也能离开开屏 —— 视觉动画的回调
     * 绝不能让用户卡在启动页（Kotlin 的 try/catch + finally 是同一意图）。
     */
    if (reduceMotion) {
      // L120-124 `alpha.snapTo(1f); delay(400); safeOnSplashFinished()`
      timers.push(window.setTimeout(finish, SPLASH_REDUCED_HOLD_MS));
      return () => {
        cancelled = true;
        timers.forEach((id) => clearTimeout(id));
      };
    }
    timers.push(
      window.setTimeout(finish, SPLASH_FADE_IN_MS + SPLASH_HOLD_MS + SPLASH_FADE_OUT_MS),
    );
    const start = performance.now();
    let raf = 0;
    // Phase 1: fade in 220ms
    const fadeIn = (now: number) => {
      if (cancelled) return;
      const t = Math.min((now - start) / SPLASH_FADE_IN_MS, 1);
      setAlpha(t);
      if (t < 1) {
        raf = requestAnimationFrame(fadeIn);
      } else {
        // 开屏海报停留 400ms（可点击随时跳过）
        timers.push(
          window.setTimeout(() => {
            // Phase 3: fade out 180ms, then finish (finally { safeOnSplashFinished() })
            const outStart = performance.now();
            const fadeOut = (now2: number) => {
              if (cancelled) return;
              const t2 = Math.min((now2 - outStart) / SPLASH_FADE_OUT_MS, 1);
              setAlpha(1 - t2);
              if (t2 < 1) raf = requestAnimationFrame(fadeOut);
              else finish();
            };
            raf = requestAnimationFrame(fadeOut);
          }, SPLASH_HOLD_MS),
        );
      }
    };
    raf = requestAnimationFrame(fadeIn);
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      timers.forEach((id) => clearTimeout(id));
    };
  }, [splashPureMode, reduceMotion, finish]);

  const rootStyle = { backgroundColor: SPLASH_BACKGROUND };

  return (
    <div className="splash-page" style={rootStyle} onClick={finish} role="presentation">
      <div className="splash-layer" style={{ opacity: shownAlpha }}>
        {/* L146-178 —— 海报区；纯净模式下整段不渲染（L160-178 的分支仍在 `if (!isPureMode)` 内） */}
        {splashPureMode ? null : showCustomPoster ? (
          /* customBitmap != null — Image(contentScale = Crop, scale zoom) */
          <img
            className="splash-custom-poster"
            src={customPosterUri}
            alt={tr('开屏海报')}
            style={{ transform: `scale(${shownScale})` }}
          />
        ) : showProceduralPoster ? (
          <>
            {/* ProceduralArtisticPoster — palette gradient + radial glow */}
            <div
              className="splash-poster"
              style={{
                background: `linear-gradient(180deg, ${palette[0]} 0%, ${palette[1]} 50%, ${palette[2]} 100%)`,
              }}
            >
              {/* Canvas drawCircle: centre (w/2, h*0.4), radius w*0.7 — the geometry
                  lives in splash.css; `color` feeds its `currentcolor` stop. */}
              <div className="splash-glow" style={{ color: palette[3] }} />
              {/* Surface shape=RoundedCornerShape(20.dp), color=White 0.08, padding 32 → Column padding 24 */}
              <div className="splash-card">
                <InCardLogo />
              </div>
            </div>
          </>
        ) : null}

        {/* L180-228 —— 底部 LOGO + 金句 + 「点击跳过」只在非纯净模式出现 */}
        {splashPureMode ? null : (
          <>
            {/* Bottom scrim: fillMaxHeight(0.38), Transparent → Black 0.82 */}
            <div className="splash-scrim" />

            {/* bottom Column: padding(bottom 48, start 24, end 24) */}
            <div className="splash-bottom">
              <BottomLogo scale={shownScale} />
              <div className="splash-spacer" />
              <p className="splash-quote">{randomQuote}</p>
            </div>

            {/* Text "点击跳过" 12sp White 0.5, BottomCenter padding(bottom 16) */}
            <div className="splash-skip">{tr('点击跳过')}</div>
          </>
        )}

        {/* Decode probe: an off-screen <img> resolves the Crop/load outcome that
            `decodeSplashBitmap` decides on the IO thread (L68-78). */}
        {customPosterUri !== '' && customPosterState === 'idle' ? (
          <img
            aria-hidden="true"
            alt=""
            src={customPosterUri}
            className="splash-poster-probe"
            onLoad={() => setCustomPosterState('ok')}
            onError={() => setCustomPosterState('fail')}
          />
        ) : null}
      </div>
    </div>
  );
}
