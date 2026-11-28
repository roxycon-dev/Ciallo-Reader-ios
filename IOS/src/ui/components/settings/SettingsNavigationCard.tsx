/**
 * SettingsNavigationCard.tsx — `ui/SettingsTabScreen.kt` L1236-1256 的 React 版。
 *
 * Kotlin → TS 映射
 * ────────────────
 *   L1237-1243 `private fun SettingsNavigationCard(title, symbol, modifier, subtitle = null, onClick)`
 *                                                              → `SettingsNavigationCardProps`
 *   L1244 `val colors = MaterialTheme.colorScheme`              → `settingsNavCardPrimaryTint()` + CSS 变量
 *   L1245 `GlassCard(modifier.fillMaxWidth().wenkuTabTitle(2, strength = .55f),
 *          shape = RoundedCornerShape(16.dp), onClick = onClick)` → `<GlassCard radius={16} onClick>`
 *   L1246 `Row(Modifier.fillMaxWidth().padding(16.dp), CenterVertically)` → `.settings-navigation-card__row`
 *   L1247 `WenkuIcon(symbol, size = 24.dp, tint = colors.primary, entrance = false)`
 *                                                              → `<WenkuIcon size={24} tint={primaryPalette[i]}>`
 *   L1248 `Spacer(Modifier.width(12.dp))`                       → `.settings-navigation-card__gap`
 *   L1249 `Column(Modifier.weight(1f))`                         → `.settings-navigation-card__text`（flex column / 1 1 auto）
 *   L1250 `Text(title, SemiBold, 15.sp)`                        → `__title`（15sp / 600）
 *   L1251 `if (subtitle != null) Text(subtitle, bodySmall, colors.onSurfaceVariant)`
 *                                                              → `__subtitle`（`bodySmall`，Kotlin 侧 13sp/19sp）
 *   L1253 `WenkuIcon(WenkuSymbol.Forward, 18.dp, colors.onSurfaceVariant.copy(alpha = .6f))`
 *                                                              → `<WenkuIcon symbol="Forward" size={18}>`
 *
 * 常量来源
 * ───────
 *   L1245 `RoundedCornerShape(16.dp)`、L1246 `padding(16.dp)`、L1248 `width(12.dp)`、
 *   L1247 `size = 24.dp`、L1250 `fontSize = 15.sp`、L1253 `size = 18.dp` / `alpha = .6f`
 *   `onSurfaceVariant` = `--color-medium-gray`（`theme.css` L100 → `--wenku-ink-secondary`，
 *   与 `SettingsSectionHeader` 同一映射；该变量在运行期由 `themeCssVars.ts` 重写）
 *
 * 主题色（L1247 `colors.primary`）
 * ───────────────────────────────
 *   `Theme.kt` L62 `val targetPrimary = BasePrimaryColors.getOrElse(colorPrimaryIndex) { BasePrimaryColors[2] }`
 *   → `lightColorScheme(primary = primaryColor)`（L79 / L99）→ `colorScheme.copy(primary = …)`（L126）。
 *   即 Kotlin 的 `colors.primary` 是**用户选的调色板颜色**，不是常量。
 *   Web 侧 `--color-primary`（`theme.css` L93）全仓**没有任何写入点**（恒为 #059669，
 *   见 `styles/library.css` L2799 的既有登记），所以这里不能读该变量 —— 否则换主题色后
 *   这一行的图标仍是薄荷绿。改为与 `GlassCard.tsx` L98 同一写法：读 store 的 `primaryIndex`，
 *   取 `COLORS.primaryPalette`（= Kotlin `BasePrimaryColors` 的 5 个值，同序）。
 *
 * `bodySmall`（L1251）
 * ───────────────────
 *   `Type.kt` L109-115 **覆盖了** `bodySmall`：13sp / lineHeight 19sp / letterSpacing 0 /
 *   Normal。本文件仍按 12sp / 16sp（Material3 默认，也不是 `Type.kt` 的值）出像素 ——
 *   见文件末尾「已知偏差」。
 *
 * 已知偏差（本轮**不**修，改动会越界）
 * ─────────────────────────────────
 *  * L1251 `bodySmall`：本文件 `SETTINGS_NAV_CARD_SUBTITLE_SP` / `_LINE_SP` 仍是 12 / 16。
 *    正确值是 13 / 19（`Type.kt` L109-115，`@core/ui-theme` 的 `typography('bodySmall')` 已是
 *    13/19）。改这两个常量会连带改两个**不属于**本任务写集合的测试
 *    （`tests/unit/settingsRowsParity.test.tsx` L415-417 / L430-431、
 *    `tests/unit/wenkuGlassControls.test.tsx` L360-361），故本轮只登记。
 *  * `modifier.testTag(...)` 在 Kotlin 里挂在 **GlassCard 本体**上；Web 的 `GlassCard` 没有
 *    `testId` 入参，所以 `data-testid` 落在外面这层 `div.settings-navigation-card` 上
 *    （多一层无样式包装，几何结果一致）。
 *  * `wenkuTabTitle(2, strength = .55f)` 是**挂载时钟**修饰符（`WenkuMotion.kt` L175-191），
 *    Web 端没有 `LocalWenkuSequence`；与 `WenkuSectionHeader` 同一决策：默认关，终端几何一致，
 *    只省掉入场位移/alpha 的那 420ms。
 *  * 调用点 `device_transfer_entry` / `library_help_entry_card` 的 `testTag`
 *    （`SettingsTabScreen.kt` L956 / L967）→ `testId`。
 */

import type { CSSProperties } from 'react';

import { COLORS } from '../../theme/tokens';
import { useAppStore } from '../../state/appStore';
import { GlassCard } from '../GlassCard';
import { WenkuIcon } from '../wenku/WenkuIcon';
import type { WenkuSymbol } from '../wenku/WenkuIcon';
import '../../../styles/settings.css';

/** L1245 `RoundedCornerShape(16.dp)`。 */
export const SETTINGS_NAV_CARD_RADIUS_PX = 16;
/** L1246 `Modifier.fillMaxWidth().padding(16.dp)`。 */
export const SETTINGS_NAV_CARD_PADDING_PX = 16;
/** L1248 `Spacer(Modifier.width(12.dp))`。 */
export const SETTINGS_NAV_CARD_GAP_PX = 12;
/** L1247 `WenkuIcon(symbol, size = 24.dp)`。 */
export const SETTINGS_NAV_CARD_ICON_PX = 24;
/** L1253 `WenkuIcon(WenkuSymbol.Forward, size = 18.dp)`。 */
export const SETTINGS_NAV_CARD_CHEVRON_PX = 18;
/** L1253 `onSurfaceVariant.copy(alpha = .6f)`。 */
export const SETTINGS_NAV_CARD_CHEVRON_ALPHA = 0.6;
/** L1250 `fontSize = 15.sp`（`FontWeight.SemiBold`）。 */
export const SETTINGS_NAV_CARD_TITLE_SP = 15;
/**
 * L1251 `MaterialTheme.typography.bodySmall` 的 fontSize。
 *
 * ⚠️ 已知偏差：`Type.kt` L109-115 把 `bodySmall` 覆盖成 13sp / 19sp，这里仍是 12 / 16
 * （Material3 默认值）。见文件头「已知偏差」。
 */
export const SETTINGS_NAV_CARD_SUBTITLE_SP = 12;
/** L1251 `bodySmall` 的 lineHeight（同上，正确值 19）。 */
export const SETTINGS_NAV_CARD_SUBTITLE_LINE_SP = 16;
/** L1245 `wenkuTabTitle(2, strength = .55f)` 的两个参数（登记用，Web 端不入场）。 */
export const SETTINGS_NAV_CARD_TAB_TITLE_ORDER = 2;
export const SETTINGS_NAV_CARD_TAB_TITLE_STRENGTH = 0.55;

/** `theme.css` L100 `--color-medium-gray` 的静态兜底（与 `theme.css` L93 同一取值习惯）。 */
const FALLBACK_PRIMARY = '#059669';

/**
 * L1247 `tint = colors.primary`（`Theme.kt` L62 / L79 / L126）。
 *
 * `BasePrimaryColors.getOrElse(colorPrimaryIndex) { BasePrimaryColors[2] }` 的等价：
 * `COLORS.primaryPalette` 就是那 5 个值、同一顺序；越界回落到索引 2（绿）。
 */
export function settingsNavCardPrimaryTint(primaryIndex: number): string {
  return COLORS.primaryPalette[primaryIndex] ?? COLORS.primaryPalette[2] ?? FALLBACK_PRIMARY;
}

export interface SettingsNavigationCardProps {
  readonly title: string;
  readonly symbol: WenkuSymbol;
  /** Kotlin `subtitle: String? = null` —— 为 null/undefined 时整行不渲染。 */
  readonly subtitle?: string | null;
  readonly onClick: () => void;
  /** Kotlin `modifier` 里的 `testTag(...)`。 */
  readonly testId?: string;
  readonly className?: string;
  readonly style?: CSSProperties;
}

/**
 * 设置页跳转卡片：16px 圆角玻璃卡 + 24px 主色图标 + 15sp 标题（可选副标题）+ 18px 右箭头。
 * Kotlin: `ui/SettingsTabScreen.kt` L1236-1256（6 个生产调用点：L314 / L322 / L332 / L942 / L954 / L965）。
 */
export function SettingsNavigationCard(props: SettingsNavigationCardProps) {
  const primaryIndex = useAppStore((state) => state.primaryIndex);
  const primaryTint = settingsNavCardPrimaryTint(primaryIndex);

  const classNames = ['settings-navigation-card'];
  if (props.className !== undefined && props.className !== '') classNames.push(props.className);

  return (
    <div className={classNames.join(' ')} data-testid={props.testId} style={props.style}>
      <GlassCard
        radius={SETTINGS_NAV_CARD_RADIUS_PX}
        padding={SETTINGS_NAV_CARD_PADDING_PX}
        onClick={props.onClick}
      >
        <div className="settings-navigation-card__row">
          <WenkuIcon
            symbol={props.symbol}
            size={SETTINGS_NAV_CARD_ICON_PX}
            tint={primaryTint}
          />
          <span
            className="settings-navigation-card__gap"
            style={{ width: `${String(SETTINGS_NAV_CARD_GAP_PX)}px` }}
          />
          <span className="settings-navigation-card__text">
            <span
              className="settings-navigation-card__title"
              style={{ fontSize: `${String(SETTINGS_NAV_CARD_TITLE_SP)}px` }}
            >
              {props.title}
            </span>
            {/* L1251 `if (subtitle != null)` —— Kotlin 的 `String?` 同时覆盖 null 与"没传"。 */}
            {props.subtitle == null ? null : (
              <span
                className="settings-navigation-card__subtitle"
                style={{
                  fontSize: `${String(SETTINGS_NAV_CARD_SUBTITLE_SP)}px`,
                  lineHeight: `${String(SETTINGS_NAV_CARD_SUBTITLE_LINE_SP)}px`,
                }}
              >
                {props.subtitle}
              </span>
            )}
          </span>
          <WenkuIcon
            symbol="Forward"
            size={SETTINGS_NAV_CARD_CHEVRON_PX}
            tint={`color-mix(in srgb, var(--color-medium-gray) ${
              String(SETTINGS_NAV_CARD_CHEVRON_ALPHA * 100)
            }%, transparent)`}
          />
        </div>
      </GlassCard>
    </div>
  );
}
