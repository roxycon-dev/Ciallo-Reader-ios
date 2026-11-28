/**
 * `ReaderScreen.kt` L4199-4309（Android 1.6.9）批注 / 书签面板 → 本文件。
 *
 * Kotlin → TS 映射
 * ────────────────
 *   L4199     `if (showAnnotationsSheet)` + `PullOutBottomSheet`        → `rd-sheet-backdrop` / `rd-sheet`
 *   L4208     `LocalOverlayClose.current`（选择后先关面板再跳转）        → 调用方在 `onSelect*` 里收面板
 *   L4211     `widthIn(max = AdaptiveSpec.sheetMaxWidth)` + `SpaceLg`    → `.rd-sheet`（max-width 560px / 16px 内边距）
 *   L4213-4234 `if (highlights.isNotEmpty())`：范围批注                → 可选「范围批注」段
 *   L4215     `LazyColumn(Modifier.heightIn(max = 176.dp))`              → `.rd-ann-list`
 *   L4216-4230 行：选段（2 行）+ 笔记（2 行）+ 删除                      → `.rd-ann-row`
 *   L4232-4233 `HorizontalDivider()` + `Spacer(8.dp)`                    → `.rd-ann-divider` / `.rd-ann-gap`
 *   L4235     `Text("书签记录 (${bookmarks.size})", titleMedium, Bold)`  → `.rd-sheet-title--sm`
 *   L4237     `Spacer(SpaceMd = 12.dp)`                                  → `.rd-spacer-12`
 *   L4241-4243 `if (bookmarks.isEmpty()) Text("无书签")`                 → `.rd-empty`
 *   L4247     `LazyColumn(Modifier.height(280.dp))`                      → `.rd-bookmark-list`（既有的 280px）
 *   L4251-4296 书签行：标题 + 单行摘要 + 删除（error tint）              → 既有 `.rd-bookmark-row` 标记
 *
 * 可访问性
 * ────────
 * Kotlin 用 `clickableWithFeedback` 把整行做成点击目标，删除键是行**内部**的独立按钮；
 * Web 里 `<button>` 不允许嵌套，因此每行拆成两个**兄弟**按钮：
 *   · `.rd-ann-main` / `.rd-bookmark-main` —— 选择（跳转到选段 / 书签位置）；
 *   · `.rd-icon-btn` —— 删除，带独立 `aria-label`。
 * 两个按钮都保留 48px 命中区，键盘可分别 Tab 到，读屏能区分「跳到…」与「删除…」。
 */
import type { ReactNode } from 'react';

import { tr } from '@core/i18n';
import type { Bookmark } from '@core/library/bookTypes';
import type { HighlightRow } from '@core/library/readingSessionTypes';

export interface ReaderAnnotationsSheetProps {
  readonly bookmarks: readonly Bookmark[];
  readonly highlights: readonly HighlightRow[];
  readonly onSelectBookmark: (bookmark: Bookmark) => void;
  readonly onDeleteBookmark: (bookmark: Bookmark) => void;
  readonly onSelectHighlight: (mark: HighlightRow) => void;
  readonly onDeleteHighlight: (mark: HighlightRow) => void;
  readonly onClose: () => void;
}

/** `Icons.Filled.Delete` 的文本字形替身（项目无图标字体，同 `ReaderPage` 的 `Glyph`）。 */
function DeleteGlyph(): ReactNode {
  return (
    <span className="rd-glyph" aria-hidden="true">
      🗑
    </span>
  );
}

export function ReaderAnnotationsSheet(props: ReaderAnnotationsSheetProps): ReactNode {
  return (
    <div className="rd-sheet-backdrop" role="presentation" onClick={props.onClose}>
      <div
        className="rd-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="rd-ann-title"
        data-testid="reader-annotations-sheet"
        onClick={(event) => event.stopPropagation()}
      >
        {/* L4213-4234 范围批注：只在有批注时出现，列表最高 176px。 */}
        {props.highlights.length > 0 ? (
          <section className="rd-ann-annotations" aria-labelledby="rd-ann-highlights-title">
            <h2 className="rd-ann-section-title" id="rd-ann-highlights-title">
              {tr('范围批注')}
            </h2>
            <div className="rd-ann-list" role="list">
              {props.highlights.map((mark) => {
                const key = `h${String(mark.id ?? 0)}`;
                return (
                  <div className="rd-ann-row" role="listitem" key={key}>
                    {/* L4218-4227：点正文跳回原文位置（面板由调用方关闭）。 */}
                    <button
                      type="button"
                      className="rd-ann-main"
                      onClick={() => props.onSelectHighlight(mark)}
                    >
                      {/* `<button>` 只允许短语内容，所以这里是 `<span>`（CSS 用
                          `display: -webkit-box` 做两行截断，视觉等同 Kotlin 的 Text）。 */}
                      <span className="rd-ann-snippet">{mark.selectedText}</span>
                      {mark.note.trim() !== '' ? (
                        <span className="rd-ann-note">{mark.note}</span>
                      ) : null}
                    </button>
                    {/* L4228 `AppIconButton(Icons.Filled.Delete, tr("删除"))` */}
                    <button
                      type="button"
                      className="rd-icon-btn rd-ann-delete"
                      aria-label={tr('删除')}
                      onClick={() => props.onDeleteHighlight(mark)}
                    >
                      <DeleteGlyph />
                    </button>
                  </div>
                );
              })}
            </div>
            <hr className="rd-ann-divider" />
            <div className="rd-ann-gap" />
          </section>
        ) : null}

        {/* L4235 书签记录标题（含数量）。 */}
        <h2 className="rd-sheet-title rd-sheet-title--sm" id="rd-ann-title">
          {`书签记录 (${String(props.bookmarks.length)})`}
        </h2>
        <div className="rd-spacer-12" />

        {/* L4241-4243 空态。 */}
        {props.bookmarks.length === 0 ? (
          <p className="rd-empty">{tr('无书签')}</p>
        ) : (
          <div className="rd-bookmark-list">
            {props.bookmarks.map((bookmark) => (
              <div className="rd-bookmark-row" key={`b${String(bookmark.id ?? 0)}`}>
                <button
                  type="button"
                  className="rd-bookmark-main"
                  onClick={() => props.onSelectBookmark(bookmark)}
                >
                  <p className="rd-bookmark-title">{bookmark.title}</p>
                  <p className="rd-bookmark-snippet">{bookmark.snippet}</p>
                </button>
                <button
                  type="button"
                  className="rd-icon-btn rd-ann-delete"
                  aria-label={tr('删除')}
                  onClick={() => props.onDeleteBookmark(bookmark)}
                >
                  <DeleteGlyph />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
