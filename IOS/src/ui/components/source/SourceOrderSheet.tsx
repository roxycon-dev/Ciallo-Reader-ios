/**
 * SourceOrderSheet.tsx —— 「书源排序」入口行 + 底部面板的呈现层。
 *
 * 权威源（Android 1.6.9）：
 *   · `ui/source/SourceOrderSheet.kt` L51-175 —— 本文件逐段对应的 composable；
 *   · `ui/source/SourceManagementScreen.kt` L475-477 / L526-531 —— 入口行的挂载位置
 *     （快捷入口卡之后、导入行之前）与 `SourceOrderSheet(...)` 的挂载点；
 *   · `source/SourceOrdering.kt` —— 三种模式与 `applyTo` 的排序语义。
 *
 * Kotlin → TS 映射
 * ─────────────────
 *   L51-55  `SourceSortMode.label()`               → `@core/ui/sourceOrderSheet` 的 `label()`
 *   L57-61  `SourceSortMode.symbol()`              → `symbol()`（contents / filter / speed）
 *   L64-86  `SourceOrderEntry(mode, onClick)`      → `SourceOrderEntry`
 *   L89-175 `SourceOrderSheet(...)`                → `SourceOrderSheet`
 *   L96     `var editing by rememberSaveable`      → `editing` state
 *   L97     `var draft by rememberSaveable`        → `draft` state
 *   L101-103 `WenkuActionSheet(tr("书源排序"), …)`  → `WenkuActionSheet`（同一组件）
 *   L115-136 模式页（三个选项 + 随模式展开的内容）→ `editing === false` 分支
 *   L127    `DEFAULT -> Unit`                      → `sourceOrderExtra()` 的 `'none'`
 *   L128-130 SPEED 说明                            → `SOURCE_ORDER_SPEED_TIP`
 *   L131-134 「调整顺序」（`enabled = size > 1`）  → `sourceOrderExtra() === 'reorder'`
 *   L137-171 箭头列表页                            → `editing === true` 分支
 *   L157-161 上移 / 下移                           → `moveSourceOrder()`
 *   L166-170 保存 / 取消                           → `onSave(visible)` / `editing = false`
 *
 * 与 Kotlin 的两处有意差异：
 *   1. `AnimatedContent` 的两页切换在 Web 端用「互斥子树」表达（与
 *      `ComicSourceImportSheet` 的忙态/列表同一做法），减少动效但不丢状态：
 *      `editing` / `draft` 都在组件顶层，切页不会重置草稿。
 *   2. 箭头按钮同时是**键盘可达**的：它们是原生 `<button>`，`disabled` 由
 *      `index > 0` / `index < lastIndex` 决定，Tab + Enter 即可完成排序。
 *      （Kotlin 的 `AppIconButton` 同样靠 `enabled` 守卫，这里保持一致。）
 *
 * 草稿语义（容易写错的三条）：
 *   · 进入「调整顺序」时的草稿是 `ordering.applyTo(sources, CUSTOM)` 的 id 序列，
 *     **不是** `customIds` 本身 —— 这样第一次排序时列表已经按当前显示顺序铺开；
 *   · 列表只渲染 id 还存在的源（`visibleOrderIds`），删掉的源不会留空行；
 *   · 保存交出去的是**过滤后的可见序列**（Kotlin `onSave(visible)`）。
 */

import { useMemo, useState } from 'react';

import { tr } from '@core/i18n';
import {
  applySourceOrdering,
  type SourceOrdering,
  type SourceSortMode,
} from '@core/source/sourceOrdering';
import {
  SOURCE_ORDER_CANCEL_LABEL,
  SOURCE_ORDER_LIST,
  SOURCE_ORDER_REORDER_TIP,
  SOURCE_ORDER_REORDER_TITLE,
  SOURCE_ORDER_SAVE_LABEL,
  SOURCE_ORDER_SHEET_TITLE,
  SOURCE_ORDER_SPEED_TIP,
  label,
  moveSourceOrder,
  sourceOrderExtra,
  symbol,
  visibleOrderIds,
} from '@core/ui/sourceOrderSheet';
import { WenkuActionSheet } from '@ui/components/wenku/WenkuActionSheet';
import { WenkuTextButton } from '@ui/components/wenku/WenkuGlass';
import { WenkuIcon } from '@ui/components/wenku/WenkuIcon';
import type { WenkuSymbol } from '@ui/components/wenku/WenkuIcon';

import '../../../styles/sources.css';

/** `SourceOrderSheet.kt:57-61` 的 symbol 名 → `WenkuSymbol`（首字母大写）。 */
const ORDER_SYMBOL: Readonly<Record<ReturnType<typeof symbol>, WenkuSymbol>> = {
  contents: 'Contents',
  filter: 'Filter',
  speed: 'Speed',
};

/** 排序面板只需要 id / name —— 不把 `BookSource` 整个拖进呈现层。 */
export interface OrderSource {
  readonly id: string;
  readonly name: string;
}

/**
 * `SourceOrderSheet.kt:64-86` `SourceOrderEntry(mode, onClick)`。
 *
 * Kotlin 用 `GlassKitCard(shape = 22.dp, interactiveHighlight = true)` 包一行
 * `heightIn(min = 56.dp)`：左侧模式图标 / 「书源排序」/ 当前模式文案 / `Forward`。
 * Web 端用 `.source-order-entry`（面板 72% + backdrop blur，和快捷入口卡同一层玻璃）。
 */
export function SourceOrderEntry(props: {
  readonly mode: SourceSortMode;
  readonly onClick: () => void;
}) {
  return (
    <button
      type="button"
      className="source-order-entry"
      data-testid="source-order-entry"
      onClick={props.onClick}
    >
      <span className="source-order-entry__icon" aria-hidden="true">
        <WenkuIcon symbol={ORDER_SYMBOL[symbol(props.mode)]} size={20} />
      </span>
      <span className="source-order-entry__title">{tr(SOURCE_ORDER_SHEET_TITLE)}</span>
      <span className="source-order-entry__value">{label(props.mode)}</span>
      <span className="source-order-entry__chevron" aria-hidden="true">
        <WenkuIcon symbol="Forward" size={16} />
      </span>
    </button>
  );
}

export interface SourceOrderSheetProps {
  readonly ordering: SourceOrdering;
  readonly sources: readonly OrderSource[];
  readonly onDismiss: () => void;
  /** `onMode`：选项被点中时立即生效（Kotlin L118）。 */
  readonly onMode: (mode: SourceSortMode) => void;
  /** `onSave`：交出过滤后的可见 id 序列（Kotlin L168 `onSave(visible)`）。 */
  readonly onSave: (ids: readonly string[]) => void;
}

const MODES: readonly SourceSortMode[] = ['DEFAULT', 'CUSTOM', 'SPEED'];

export function SourceOrderSheet(props: SourceOrderSheetProps) {
  const { ordering, sources, onMode, onSave } = props;
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<readonly string[]>([]);
  const [closing, setClosing] = useState(false);

  const extra = sourceOrderExtra(ordering.mode, sources.length);

  /**
   * L139-140：`val names = sources.associate { it.id to it.name }` +
   * `val visible = draft.filter(names::containsKey)`。
   */
  const names = useMemo(() => new Map(sources.map((source) => [source.id, source.name])), [sources]);
  const visible = useMemo(() => visibleOrderIds(draft, sources), [draft, sources]);

  /** L131-134：`draft = ordering.applyTo(sources, CUSTOM).map { it.id }`。 */
  const startEditing = (): void => {
    setDraft(applySourceOrdering(ordering, sources, 'CUSTOM').map((source) => source.id));
    setEditing(true);
  };

  const commit = (): void => {
    if (closing) return;
    setClosing(true);
    onSave(visible);
  };

  return (
    <WenkuActionSheet
      title={tr(SOURCE_ORDER_SHEET_TITLE)}
      onDismiss={props.onDismiss}
      requestDismiss={closing}
      testId="source-order-sheet"
    >
      {editing ? (
        <div className="source-order-page" data-testid="source-order-edit-page">
          <h4 className="source-order-page__title">{tr(SOURCE_ORDER_REORDER_TITLE)}</h4>
          <p className="source-order-page__tip">{tr(SOURCE_ORDER_REORDER_TIP)}</p>
          <div
            className="source-order-list"
            style={{
              maxHeight: `${String(SOURCE_ORDER_LIST.maxHeightDp)}px`,
              gap: `${String(SOURCE_ORDER_LIST.spacingDp)}px`,
            }}
            role="list"
          >
            {visible.map((id, index) => {
              const name = names.get(id) ?? id;
              return (
                <div
                  key={id}
                  className="source-order-row"
                  role="listitem"
                  style={{
                    borderRadius: `${String(SOURCE_ORDER_LIST.cornerDp)}px`,
                    paddingLeft: `${String(SOURCE_ORDER_LIST.paddingStartDp)}px`,
                  }}
                  data-testid="source-order-row"
                >
                  <span className="source-order-row__name" title={name}>
                    {name}
                  </span>
                  <button
                    type="button"
                    className="source-order-row__move"
                    aria-label={`${tr('向上移动')} ${name}`}
                    disabled={closing || index === 0}
                    onClick={() => setDraft((prev) => moveSourceOrder(prev, index, 'up'))}
                  >
                    <WenkuIcon symbol="ArrowUp" size={20} />
                  </button>
                  <button
                    type="button"
                    className="source-order-row__move"
                    aria-label={`${tr('向下移动')} ${name}`}
                    disabled={closing || index === visible.length - 1}
                    onClick={() => setDraft((prev) => moveSourceOrder(prev, index, 'down'))}
                  >
                    <WenkuIcon symbol="ArrowDown" size={20} />
                  </button>
                </div>
              );
            })}
          </div>
          {/* L166：保存后立即生效；L170：取消只回到选项页，不丢弃已选模式。 */}
          <WenkuTextButton
            text={tr(SOURCE_ORDER_SAVE_LABEL)}
            onClick={commit}
            enabled={!closing}
            selected
            symbol="Check"
            className="source-order-page__action wenku-sheet__part"
            testId="source-order-save"
          />
          <WenkuTextButton
            text={tr(SOURCE_ORDER_CANCEL_LABEL)}
            onClick={() => setEditing(false)}
            enabled={!closing}
            symbol="Close"
            className="source-order-page__action wenku-sheet__part"
            testId="source-order-cancel"
          />
        </div>
      ) : (
        <div className="source-order-page" data-testid="source-order-mode-page">
          {MODES.map((mode) => {
            const selected = ordering.mode === mode;
            return (
              <WenkuTextButton
                key={mode}
                text={label(mode)}
                onClick={() => {
                  if (!closing) onMode(mode);
                }}
                enabled={!closing}
                selected={selected}
                symbol={selected ? 'Selected' : ORDER_SYMBOL[symbol(mode)]}
                className="source-order-page__action wenku-sheet__part"
                testId={`source-order-mode-${mode}`}
              />
            );
          })}
          {extra === 'speedTip' ? (
            <p className="source-order-page__tip wenku-sheet__part">{tr(SOURCE_ORDER_SPEED_TIP)}</p>
          ) : null}
          {extra === 'reorder' ? (
            <WenkuTextButton
              text={tr(SOURCE_ORDER_REORDER_TITLE)}
              onClick={startEditing}
              enabled={!closing && sources.length > 1}
              symbol="Up"
              className="source-order-page__action wenku-sheet__part"
              testId="source-order-reorder"
            />
          ) : null}
        </div>
      )}
    </WenkuActionSheet>
  );
}
