import { useCallback, useRef, useState, type CSSProperties } from 'react';
import { stepCounter, tr } from '@core/i18n';
import { WenkuIconButton, WenkuTextButton } from '@ui/components/wenku/WenkuGlass';
import { WenkuSectionHeader } from '@ui/components/wenku/WenkuSectionHeader';
import { mascotAssetUrl } from '@core/mascot/index';
import {
  ONBOARDING_DOT_ACTIVE_WIDTH,
  ONBOARDING_DOT_GAP,
  ONBOARDING_DOT_HEIGHT,
  ONBOARDING_DOT_INACTIVE_WIDTH,
  ONBOARDING_PAGES,
  isLastOnboardingPage,
  onboardingIndexLabel,
  onboardingPageAt,
  type OnboardingPageDef,
} from '@core/onboarding/onboardingPages';
import { useAppStore } from '@ui/state/appStore';
import '../../styles/onboarding.css';

/**
 * Ported from Android `ui/OnboardingScreen.kt`（全部文案与结构以 Kotlin 原文为准）。
 *
 * Kotlin → TS 映射
 * ────────────────
 *  L45-86   4 页数据（title / description / imageRes / label / code）
 *             → `@core/onboarding/onboardingPages` 的 `ONBOARDING_PAGES`
 *             Kotlin 的 title/description/label 是 `tr()` getter（读取时翻译），
 *             这里同样在**渲染时** `tr(raw…)`，不在模块顶层翻译。
 *  L96-101  `fun finish() { if (finishing) return; finishing = true; …; onFinished() }`
 *             → `finish()` + `finishingRef` 闩锁（同一 tick 内重复调用只生效一次）
 *  L103     `BackHandler(enabled = page > 0 && !finishing) { page-- }`
 *             → 「上一步」按钮（Web 无系统返回键；见下方 ADAPTATION）
 *  L114-133 顶部 `Box(heightIn(min = 54.dp))`：
 *             `page > 0` 时左侧 `WenkuIconButton(ArrowBack, "上一步")`；
 *             右侧常驻 `WenkuTextButton("跳过", ::finish, compact, Forward)`
 *  L135-142 `WenkuPlaneTabSwitcher` → `.onboarding-slide` 位移 + 淡入（300ms）
 *  L149-163 步骤点：`Row(spacedBy(5.dp))`、`Box(size(if (index == page) 22f else 7f, 5.dp))`、
 *             选中 `primary` / 未选 `outline`，并带
 *             `contentDescription = stepCounter(page + 1, onboardingPages.size)`
 *  L165-173 末页「立即开启阅读之旅」+ `WenkuSymbol.Book`，其余「下一步」+ `WenkuSymbol.Forward`；
 *             `enabled = !finishing`
 *  L180-242 `OnboardingStory`：`WenkuSectionHeader("0${index+1}", code, label)` +
 *             插画卡（`contentDescription = null`，即装饰图）+ 标题 + 描述
 *
 * 已修正的偏差（对照 Kotlin 原文）
 * ──────────────────────────────
 *  F1 四页标题/描述/标签此前是**编造**的（例如第 2 页「海量书库，源于自由」、第 4 页
 *     「Roxy 灵动吉祥物」）。Kotlin L65-86 的原文是「书库与自定义书源 / 按你的方式阅读 /
 *     和 Roxy 一起阅读」等；现改为逐字来自 `@core/onboarding/onboardingPages`，
 *     并由 `tests/unit/onboardingKotlinParity.test.ts` 直接重读 Kotlin 校验。
 *  F2 「跳过」原先既不 `tr()` 也没有 `finishing` 闩锁，点击可重复触发 finish；
 *     Kotlin 是 `WenkuTextButton(..., enabled = !finishing)` + `finish()` 内闩锁。
 *  F3 Kotlin L114-124 在 `page > 0` 时显示「上一步」返回按钮，端口完全没有 ——
 *     只能前进不能后退，现补齐。
 *  F4 步骤点几何是编的（18×8 / 8×8、margin 4）；Kotlin L154-163 是 22×5 / 7×5、间距 5。
 *  F5 圆点容器原写死 `aria-label="引导进度"`；Kotlin L150 用的是
 *     `stepCounter(page + 1, size)` →「第 N 步，共 M 步」。
 *  F6 `badgeText`（「全新体验」等胶囊徽章）与 `aria-label="Onboarding illustration"`
 *     在 Kotlin 里都不存在：前者是无中生有的元素，后者与 `contentDescription = null`
 *     （装饰图）相反。两者都已删除。
 *  F7 末页 CTA 的图标：Kotlin `wenkuSymbol = if (last) WenkuSymbol.Book else Forward`，
 *     端口此前末页无图标。
 *
 * ADAPTATION
 * ──────────
 *  * `BackHandler`（Android 系统返回键）在 Web 无对应物；`popstate` 会与 App 路由抢事件，
 *    因此只实现 Kotlin 同样提供的「上一步」按钮。浏览器返回仍由 App 级路由处理。
 *  * `WenkuPlaneTabSwitcher` 的横向翻页 → CSS `onboarding-slide-in`（300ms），
 *    与 `WenkuMotion.settleSpec()` 的观感一致（样式表 `src/styles/onboarding.css` 不在本次
 *    可改范围内，故仅复用既有类名）。
 *  * 插画尺寸沿用卡片内的 140×140（Kotlin `OnboardingStory` 是
 *    `(viewportHeight * .40f).coerceIn(96.dp, 190.dp)`，依赖 BoxWithConstraints 的实测高度）。
 */

/** Kotlin L114 `heightIn(min = 54.dp)`。 */
const HEADER_MIN_HEIGHT = 54;
/** Kotlin L112 `padding(horizontal = 22.dp)`。 */
const PAGE_HORIZONTAL_PADDING = 22;

/*
 * Kotlin L183 `val imageSize = (viewportHeight * .40f).coerceIn(96.dp, 190.dp)`：
 * 这个尺寸约束的是**图片**，不是卡片 —— 卡片是 `WenkuContentPanel(Modifier.fillMaxWidth())`。
 * 旧实现把 200×200 套在卡片上、图片又被写死 140px，于是卡片变成一个居中的方块，
 * 而 Android 是全宽卡片里放一张居中的 190dp 立绘（实测 diff 里立绘周围整片红）。
 *
 * `40vh` 近似 `40% × 内容区高度`（内容区 ≈ 视口 - 54 头部 - 85 底部），本机恒落到
 * 190px 上界，与 Android 一致；短屏时随视口收缩，仍落在 96..190 区间内。
 */
const ILLUSTRATION_STYLE: CSSProperties = {
  display: 'block',
  width: 'clamp(96px, 40vh, 190px)',
  height: 'clamp(96px, 40vh, 190px)',
  objectFit: 'contain',
};

/** Kotlin L149-151 `Row(horizontalArrangement = Arrangement.spacedBy(5.dp))`。 */
const DOTS_ROW_STYLE: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: ONBOARDING_DOT_GAP,
};

/** `WenkuSymbol`（`WenkuIcon.tsx`）覆盖 Kotlin 的 `WenkuSymbol.Forward` / `Book`。 */
const CTA_SYMBOL_NEXT = 'Forward';
const CTA_SYMBOL_LAST = 'Book';

export function OnboardingPage() {
  // var page by rememberSaveable { mutableIntStateOf(0) }
  const [currentPage, setCurrentPage] = useState(0);
  // var finishing by remember { mutableStateOf(false) }
  const [finishing, setFinishing] = useState(false);
  const finishingRef = useRef(false);
  const setRoute = useAppStore((s) => s.setRoute);
  const setHasSeenOnboarding = useAppStore((s) => s.setHasSeenOnboarding);

  /** Kotlin L96-101 —— 闩锁保证 `onFinished()` 只跑一次（跳过按钮与末页 CTA 共用）。 */
  const finish = useCallback((): void => {
    if (finishingRef.current) return;
    finishingRef.current = true;
    setFinishing(true);
    setHasSeenOnboarding(true);
    setRoute('main');
  }, [setHasSeenOnboarding, setRoute]);

  /** Kotlin L119 `onClick = { if (!finishing && page > 0) page-- }`。 */
  const goBack = useCallback((): void => {
    if (finishingRef.current) return;
    setCurrentPage((p) => (p > 0 ? p - 1 : 0));
  }, []);

  /** Kotlin L168 `{ if (!finishing) { if (last) finish() else page++ } }`。 */
  const handleAction = useCallback((): void => {
    if (finishingRef.current) return;
    setCurrentPage((p) => {
      if (isLastOnboardingPage(p)) {
        finish();
        return p;
      }
      return p + 1;
    });
  }, [finish]);

  const page: OnboardingPageDef = onboardingPageAt(currentPage);
  const last = isLastOnboardingPage(currentPage);

  return (
    <div className="onboarding-page" data-testid="onboarding_screen">
      {/* Kotlin L114-133 —— 顶部 54dp 行：左「上一步」（page > 0）、右常驻「跳过」 */}
      <div
        className="onboarding-header"
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: currentPage > 0 ? 'space-between' : 'flex-end',
          minHeight: HEADER_MIN_HEIGHT,
          paddingLeft: PAGE_HORIZONTAL_PADDING,
          paddingRight: PAGE_HORIZONTAL_PADDING,
        }}
      >
        {currentPage > 0 ? (
          <WenkuIconButton
            symbol="Back"
            contentDescription={tr('上一步')}
            onClick={goBack}
            enabled={!finishing}
            testId="onboarding_back_button"
          />
        ) : null}
        <WenkuTextButton
          text={tr('跳过')}
          onClick={finish}
          compact
          enabled={!finishing}
          symbol={CTA_SYMBOL_NEXT}
          testId="onboarding_skip_button"
        />
      </div>

      <div
        className="onboarding-content"
        data-testid="onboarding_content_container"
        style={{ paddingLeft: PAGE_HORIZONTAL_PADDING, paddingRight: PAGE_HORIZONTAL_PADDING }}
      >
        <div key={currentPage} className="onboarding-slide onboarding-slide--enter">
          {/* Kotlin L227 / L234 `WenkuSectionHeader("0${index + 1}", page.code, page.label)` */}
          <WenkuSectionHeader
            index={onboardingIndexLabel(currentPage)}
            latin={page.code}
            title={tr(page.rawLabel)}
          />

          <div className="onboarding-spacer-14" />

          {/*
            Kotlin L186-195 `WenkuContentPanel(Modifier.fillMaxWidth()) { Image(size(imageSize)) }`
            —— 卡片是**全宽面板**，里面放一张限高的立绘。间距走 Kotlin L217 的
            `Arrangement.spacedBy(14.dp)`，不是这里的 24/32/16 三档混用。
          */}
          <div
            className="onboarding-card"
            data-testid={`onboarding_illustration_card_${currentPage}`}
          >
            <img
              className="onboarding-mascot"
              src={mascotAssetUrl(page.imageRes)}
              alt=""
              style={ILLUSTRATION_STYLE}
            />
          </div>

          <div className="onboarding-spacer-14" />

          {/* Kotlin L197-203 `Text(page.title, headlineSmall, ExtraBold)` → 18sp / 800 */}
          <h2 className="onboarding-title">{tr(page.rawTitle)}</h2>

          <div className="onboarding-spacer-14" />

          {/* Kotlin L204-210 `Text(page.description, bodyMedium, onSurfaceVariant)` → 14sp / lh21 */}
          <p className="onboarding-desc">{tr(page.rawDescription)}</p>
        </div>
      </div>

      {/* Kotlin L144-174 —— 底部：步骤点 + CTA，padding(top 8, bottom 14)，spacedBy(10) */}
      <div
        className="onboarding-bottom"
        style={{ paddingTop: 8, paddingBottom: 14, gap: 10 }}
      >
        {/* Kotlin L149-164 —— `semantics { contentDescription = stepCounter(page + 1, size) }` */}
        <div
          className="onboarding-dots"
          role="group"
          aria-label={stepCounter(currentPage + 1, ONBOARDING_PAGES.length)}
          style={{ ...DOTS_ROW_STYLE, paddingBottom: 0 }}
        >
          {ONBOARDING_PAGES.map((item, index) => {
            const selected = index === currentPage;
            return (
              <span
                key={item.code}
                className={`onboarding-dot${selected ? ' onboarding-dot--selected' : ''}`}
                aria-current={selected ? 'step' : undefined}
                style={{
                  width: selected ? ONBOARDING_DOT_ACTIVE_WIDTH : ONBOARDING_DOT_INACTIVE_WIDTH,
                  height: ONBOARDING_DOT_HEIGHT,
                  margin: 0,
                  borderRadius: 999,
                }}
              />
            );
          })}
        </div>

        {/* Kotlin L165-173 —— `WenkuTextButton(…, selected = true, fullWidth)`。
            注意**不是** `AppButton variant="primary"`：Kotlin 的选中态是
            `WenkuGlassSurface(tint = lerp(panel, primary, .17f))` —— 面板色掺 17% 主色的
            淡薄荷底 + 深色字，不是蓝绿渐变白字。实测像素 diff 里那一整块红就是这一处。 */}
        <WenkuTextButton
          text={last ? tr('立即开启阅读之旅') : tr('下一步')}
          selected
          enabled={!finishing}
          symbol={last ? CTA_SYMBOL_LAST : CTA_SYMBOL_NEXT}
          onClick={handleAction}
          testId="onboarding_action_button"
          style={{ width: '100%' }}
        />
      </div>
    </div>
  );
}
