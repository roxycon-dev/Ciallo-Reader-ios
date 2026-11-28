/**
 * `discover/DiscoverDesign.kt` L61-69 `DiscoverEmptyState` 的 React 层。
 *
 * Kotlin 原文
 * ───────────
 * ```kotlin
 * @Composable
 * fun DiscoverEmptyState(mascotResId: Int, title: String, description: String, actionLabel: String, onActionClick: () -> Unit) {
 *     Column(Modifier.fillMaxWidth().padding(12.dp), horizontalAlignment = Alignment.CenterHorizontally,
 *            verticalArrangement = Arrangement.spacedBy(12.dp)) {
 *         Image(painterResource(mascotResId), null, Modifier.size(120.dp))
 *         Text(title, fontSize = 16.sp, fontWeight = FontWeight.SemiBold, color = discoverInk(), textAlign = TextAlign.Center)
 *         Text(description, fontSize = 13.sp, color = discoverInk().copy(alpha = .64f), textAlign = TextAlign.Center)
 *         PullOutButton(onActionClick, Modifier.heightIn(min = 48.dp), shape = CircleShape,
 *             colors = ButtonDefaults.buttonColors(contentColor = contrastInk(MaterialTheme.colorScheme.primary))) { Text(actionLabel) }
 *     }
 * }
 * ```
 *
 * 逐项对应：120dp 素材 / 12dp 内边距 / 12dp 行距 / 标题 16sp SemiBold / 说明 13sp @0.64 /
 * 按钮最小高 48dp + 全圆角 + 前景 `contrastInk(primary)`。素材走
 * `mascotAssetUrl()`（`MascotSpriteSheet.kt` 的 drawable id → `/mascot/<key>.webp`）。
 *
 * 为什么内联样式而不是 CSS 类：`styles/discover.css` 不在本轮可改范围（它不是
 * discover 组件目录下的文件），而 Kotlin 这些数值是**结构常量**、没有随主题变化的项
 * （颜色全部读 `currentColor` / `--color-primary`），内联反而更难漂移。
 */
import type { ReactElement } from 'react';

import { mascotAssetUrl } from '@core/mascot';

export interface DiscoverEmptyStateProps {
  /** Kotlin `mascotResId: Int` —— `MascotSpriteSheet.idleDrawable` / `sadDrawable`。 */
  readonly mascot: string;
  readonly title: string;
  readonly description: string;
  readonly actionLabel: string;
  readonly onAction: () => void;
}

/** L61-69 `DiscoverEmptyState`。 */
export function DiscoverEmptyState(props: DiscoverEmptyStateProps): ReactElement {
  return (
    <div className="discover-empty" data-testid="discover_empty_state">
      <img
        className="discover-empty__mascot"
        src={mascotAssetUrl(props.mascot)}
        alt=""
        aria-hidden="true"
        width={120}
        height={120}
      />
      <p className="discover-empty__title">{props.title}</p>
      <p className="discover-empty__description">{props.description}</p>
      <button type="button" className="discover-empty__action" onClick={props.onAction}>
        {props.actionLabel}
      </button>
      {/* 结构与字号照 Kotlin（12dp 内边距、12dp 行距、120dp 素材、16/13sp、48dp 最小高）。 */}
      <style>{`
        .discover-empty {
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          width: 100%;
          gap: 12px;
          padding: 12px;
          text-align: center;
        }
        .discover-empty__mascot { width: 120px; height: 120px; object-fit: contain; }
        .discover-empty__title {
          margin: 0;
          font-size: 16px;
          font-weight: 600;
          color: var(--wenku-ink);
        }
        .discover-empty__description {
          margin: 0;
          font-size: 13px;
          color: color-mix(in srgb, var(--wenku-ink) 64%, transparent);
        }
        .discover-empty__action {
          min-height: 48px;
          padding: 0 20px;
          border: none;
          border-radius: 999px;
          background: var(--color-primary);
          color: var(--wenku-paper);
          font: inherit;
          font-size: 14px;
          cursor: pointer;
        }
      `}</style>
    </div>
  );
}
