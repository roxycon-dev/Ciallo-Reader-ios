import { type CSSProperties, type ReactNode } from 'react';
import { DESIGN_TOKENS, MOTION } from '../theme/tokens';
import { withAlpha } from '../../core/glass/color';
import { GlassCard } from './GlassCard';

/**
 * TabScreenHeader.kt:212-283 — the page owns the outside gutter and the
 * surface applies the single inset around the title and control slots.
 */
export function TabScreenHeader(props: {
  title: string;
  subtitle?: string;
  collapsed?: boolean;
  titleColor?: string;
  titleVisible?: boolean;
  leading?: ReactNode;
  trailing?: ReactNode;
}) {
  const collapsed = props.collapsed === true;
  const titleVisible = props.titleVisible !== false;

  const outerV = collapsed ? 0 : 4;
  const innerV = collapsed ? 4 : 8;
  const titleSize = collapsed ? 19 : 24;
  const subtitleHidden = collapsed || props.subtitle === undefined;

  const titleStyle: CSSProperties = {
    fontSize: titleSize,
    fontFamily: DESIGN_TOKENS.font.family.serif,
    fontWeight: 700,
    color: `var(--app-wallpaper-title, ${props.titleColor ?? DESIGN_TOKENS.color.darkCharcoal})`,
    transition: `font-size ${MOTION.headerCollapse}ms ${MOTION.easeOut}`,
  };

  // subtitle color = titleColor.copy(alpha = 0.75f)
  const subtitleColor =
    props.titleColor !== undefined
      ? withAlpha(props.titleColor, 0.75)
      : DESIGN_TOKENS.color.mediumGray;

  const subtitleStyle: CSSProperties = {
    fontSize: 12,
    fontWeight: 500,
    letterSpacing: 1.5,
    color: subtitleColor,
    height: subtitleHidden ? 0 : 20,
    opacity: subtitleHidden ? 0 : 1,
    transition: `height ${MOTION.headerCollapse}ms ${MOTION.easeOut}, opacity 180ms ${MOTION.easeOut}`,
  };

  return (
    <GlassCard
      radius={DESIGN_TOKENS.radius.xl}
      padding={0}
      className="tab-screen-header"
      style={{ marginBlock: outerV }}
    >
      <div
        className="tab-screen-header__row"
        style={{
          padding: `${innerV}px 20px`,
          alignItems: 'center',
          gap: 0,
          minHeight: collapsed ? undefined : 64,
          transition: `padding-top ${MOTION.headerCollapse}ms ${MOTION.easeOut}, padding-bottom ${MOTION.headerCollapse}ms ${MOTION.easeOut}`,
        }}
      >
        {props.leading !== undefined ? (
          <div className="tab-screen-header__leading">{props.leading}</div>
        ) : null}
        {titleVisible ? (
          <>
            <div className="tab-screen-header__titles">
              <h1 className="tab-screen-header__title" style={titleStyle}>
                {props.title}
              </h1>
              {props.subtitle !== undefined ? (
                <p
                  className={
                    subtitleHidden
                      ? 'tab-screen-header__subtitle tab-screen-header__subtitle--hidden'
                      : 'tab-screen-header__subtitle'
                  }
                  style={subtitleStyle}
                >
                  {props.subtitle}
                </p>
              ) : null}
            </div>
          </>
        ) : null}
        {props.trailing !== undefined ? (
          <div className="tab-screen-header__trailing">{props.trailing}</div>
        ) : null}
      </div>
    </GlassCard>
  );
}

/** Kotlin `rememberHeaderCollapsed` (TabScreenHeader.kt L52-58) — 滚过首项 20dp 即收起。 */
export const HEADER_COLLAPSE_THRESHOLD_DP = 20;

