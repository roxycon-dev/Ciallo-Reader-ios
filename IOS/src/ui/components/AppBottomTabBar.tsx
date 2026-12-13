import { useSyncExternalStore, type Ref } from 'react';
import { shelfChrome } from './shelf/shelfChrome';
import { tr } from '@core/i18n';
import { MOTION } from '../theme/tokens';
import { WenkuIcon, type WenkuSymbol } from './wenku/WenkuIcon';

export type TabKey = 'library' | 'discover' | 'bookshelf' | 'stats' | 'settings';

const TAB_DEFS: ReadonlyArray<{ key: TabKey; label: string; icon: WenkuSymbol }> = [
  { key: 'library', label: '书库', icon: 'Search' },
  { key: 'discover', label: '发现', icon: 'Discover' },
  { key: 'bookshelf', label: '书架', icon: 'Shelf' },
  { key: 'stats', label: '统计', icon: 'Waveform' },
  { key: 'settings', label: '设置', icon: 'Settings' },
];

/**
 * Port of Android `ui/components/AppBottomTabBar.kt` floating dock.
 *
 * 逐值对照（1.6.6）：
 * - `:198 shape = RoundedCornerShape(28.dp)`       → CSS `border-radius: 28px`
 * - `:196 barHeight = 56.dp - 4.dp * collapse`     → 56 expanded / 52 collapsed
 * - `:204 padding = horizontal 12.dp, vertical 10.dp`
 * - `:309 effects = wenkuGlassBlur(16.dp)`          → `backdrop-filter: blur(16px)`
 * - `:313-315 onDrawSurface = panel@.70 / .78`      → 无主色渐变（旧版绿色渐变不存在）
 * - `:339-352 指示块`：`height = size.height - 8.dp`、`width = (slot - 8.dp) ≤ 52.dp`、
 *   `cornerRadius = height/2`、`topLeft.y = (size.height - height)/2` ⇒ **整高胶囊**
 * - `:468-472 icon = 21.dp`（选中 1.10 弹簧）
 * - `:540-545 label = 9.sp / lineHeight 12.sp`，选中 Bold
 * - `:506-516 badge = 13.dp 圆`，error 底 + 白字 7.sp，`>99 → "99+"`
 * - `:450-460 DockTab 高 56.dp，padding top 5.dp`
 *
 * ⚠️ 上一版把指示器写成「top 2px / 高 3px / 宽 40%」并配薄荷绿玻璃 —— 那两处
 * 正是「一眼看出不是安卓」的根因，已按 Kotlin 改正。
 */
export function AppBottomTabBar(props: {
  shellRef?: Ref<HTMLDivElement>;
  active: TabKey;
  onChange: (k: TabKey) => void;
  collapsed: boolean;
  badges?: Partial<Record<TabKey, number>>;
}) {
  const { active, onChange, collapsed, badges, shellRef } = props;
  const shelfDockVisible = useSyncExternalStore(shelfChrome.subscribe, () => shelfChrome.tabBarVisible, () => true);
  if (active === 'bookshelf' && !shelfDockVisible) return null;
  const count = TAB_DEFS.length;
  const activeIndex = Math.max(
    0,
    TAB_DEFS.findIndex((t) => t.key === active),
  );

  /**
   * 指示块几何 —— 照 Kotlin 的 px 公式（不是百分比）：
   *   slotWidth = barWidth / items.size
   *   width     = min(slotWidth - 8, 52)            （Kotlin :346）
   *   slotX     = (slot + .5) * slotWidth
   *   left      = slotX - width / 2
   * CSS 的 `min()` 在 Safari 16 已支持，与 `coerceAtMost(52.dp)` 等价。
   */
  const slotPct = 100 / count;
  const indicatorStyle = {
    left: `calc(${slotPct}% * ${activeIndex + 0.5} - (min(${slotPct}% - 8px, 52px) / 2))`,
    width: `min(${slotPct}% - 8px, 52px)`,
  };

  return (
    <div
      ref={shellRef}
      className="app-tabbar-shell"
      style={{
        position: 'fixed',
        left: 0,
        right: 0,
        bottom: 0,
        zIndex: 100,
        display: 'flex',
        justifyContent: 'center',
        pointerEvents: 'none',
        /* :204 padding(horizontal = 12.dp, vertical = 10.dp) + 安全区 */
        paddingTop: 10,
        paddingLeft: 'calc(12px + env(safe-area-inset-left, 0px))',
        paddingRight: 'calc(12px + env(safe-area-inset-right, 0px))',
        paddingBottom: 'calc(10px + var(--safe-bottom, env(safe-area-inset-bottom, 0px)))',
      }}
    >
      <div
        className="glass-tabbar"
        style={{
          pointerEvents: 'auto',
          width: '100%',
          maxWidth: 720,
          /* :196 barHeight = 56.dp - 4.dp * collapseProgress.coerceIn(0f, 1f) */
          height: collapsed ? 52 : 56,
          transition: `height ${MOTION.headerCollapse}ms ${MOTION.easeOut}`,
        }}
      >
        <div className="app-tabbar-indicator" style={indicatorStyle} />
        {TAB_DEFS.map((tab) => {
          const selected = tab.key === active;
          const badge = badges?.[tab.key];
          return (
            <button
              key={tab.key}
              type="button"
              className={
                selected
                  ? 'app-tabbar-item app-tabbar-item--selected'
                  : 'app-tabbar-item app-tabbar-item--unselected'
              }
              aria-current={selected ? 'page' : undefined}
              onClick={() => onChange(tab.key)}
            >
              <span className="app-tabbar-icon"><WenkuIcon symbol={tab.icon} active={selected} /></span>
              <span
                className={
                  collapsed
                    ? 'app-tabbar-label app-tabbar-label--hidden'
                    : 'app-tabbar-label'
                }
              >
                {tr(tab.label)}
              </span>
              {badge !== undefined ? (
                <span
                  className={
                    badge > 0
                      ? 'app-tabbar-badge'
                      : 'app-tabbar-badge app-tabbar-badge--empty'
                  }
                >
                  {badge > 99 ? '99+' : badge > 0 ? String(badge) : ''}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}
