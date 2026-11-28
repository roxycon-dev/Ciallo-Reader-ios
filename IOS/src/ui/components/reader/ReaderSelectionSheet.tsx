/**
 * `ui/reader/ReaderSelection.kt` L96-235 `ReaderSelectionSheet` → 本文件。
 *
 * 纯逻辑（`wordSelection` / 摘录卡片度量 / 批注 payload / 可用性）在 `@ui/reader/readerSelection`。
 *
 * Kotlin → TS 映射
 * ────────────────
 *   L107      `rememberCoroutineScope()`                                   → `working` 状态
 *   L108-110  `remember(selection) { TextFieldValue(passage, TextRange(start, end)) }`
 *                                                                          → `initialRange`（`initialSelectionRange`）+ 重置 effect
 *   L118-120  `start` / `end` / `excerpt`                                  → `range`（`selectionRangeOf`，每帧现算）
 *   L121-124  `fun exit(action)`：先记 afterExit，再置 close                → `exitWith`
 *   L126-148  `rememberLauncherForActivityResult(CreateDocument("image/png"))` → `DocumentPort.saveFile`
 *   L149-178  `export(save)`：渲染卡片 → 保存 / 分享                        → `exportCard`
 *   L179-183  `WenkuSheetDialog(onDismissRequest = { onDismiss(); afterExit?.invoke() }, fitKeyboard = true)`
 *                                                                          → `ReaderSheet` + `dismiss`
 *   L184-185  `Column(fillMaxWidth, heightIn max 610.dp, verticalScroll, padding h 20.dp, bottom 16.dp)`
 *   L186-190  标题（`if (editing) "范围批注" else "正文选段"`）+ 关闭
 *   L191-192  `OutlinedTextField(value, {}, readOnly = true, maxLines = 7, label = "选中文字")`
 *   L193-205  「查词 / 复制 / 添加批注」三按钮
 *   L206-221  批注编辑区：笔记（take 1200, maxLines 5）+ 高亮 / 下划线 + 保存
 *   L222      `HorizontalDivider(outlineVariant)`
 *   L223-231  「分享摘录图片 / 保存摘录图片」+ 16dp 进度圈
 *   L232      错误文案
 *
 * 四处**照着原文才看得出来**的等价点（都有 `readerSelectionHostParity` 的回归）
 * ───────────────────────────────────────────────────────────────
 * 1. **面板没有「最短选段」门槛，也没有「选得太短」文案**。宿主 `ReaderScreen.kt:1938`
 *    只判 `textSelection?.let { … }`；进面板后 `excerpt.isNotBlank()` 决定四个文字动作
 *    是否灰掉（L194 / L201 / L202 / L219），图片两个动作再叠 `&& !working`
 *    （L224 / L227）。所以「空选段」= 面板照开、按钮全灰，**不是**第 5 种状态。
 * 2. **`excerpt` 每帧从 `value.text.substring(start, end)` 现算**（L118-120），
 *    不是存下来的字符串：`range` 一旦变化（拖手柄 / 换 selection）就必须重算，
 *    否则按钮可用性与批注 payload 会和屏幕上的选区脱钩。
 * 3. **`readOnly = true` 不禁止改选区**（L191）：DOM 的 `<textarea>` 必须能被拖手柄，
 *    但失焦会把 `selectionStart/End` 折叠成 0 —— 那是浏览器噪音，不是 Kotlin 的
 *    `TextRange.Zero`（见 `trackFieldSelection`）。
 * 4. **「保存」只受 `isNotBlank()` 约束**（L219），不搭 `working`。`working` 是导图
 *    那条通路自己的状态（L150 / L175），两者互不影响。
 */
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';

import { tr } from '@core/i18n';
import { WenkuIconButton } from '@ui/components/wenku/WenkuGlass';
import { ReaderSheet } from './ReaderSheet';
import {
  EXCERPT_FAILURE_MESSAGE,
  EXCERPT_FILE_NAME,
  dismissSequence,
  initialSelectionRange,
  limitSelectionNote,
  markPayload,
  selectionActionsEnabled,
  selectionRangeOf,
  selectionSheetTitle,
  trackFieldSelection,
} from '@ui/reader/readerSelection';
import type { ReaderMarkPayload, ReaderTextSelection, SelectionRange } from '@ui/reader/readerSelection';
import { renderExcerptCardPng } from '@platform/readerExcerptCard';
import '../../../styles/readerSelectionSheet.css';

export interface ReaderSelectionSheetProps {
  readonly selection: ReaderTextSelection;
  readonly book: string;
  readonly chapter: string;
  readonly onDismiss: () => void;
  readonly onDictionary: (word: string) => void;
  /** Kotlin `onMark: ((Int, Int, String, String, Boolean) -> Unit)?`；`null` 时不显示批注按钮。 */
  readonly onMark: ((payload: ReaderMarkPayload) => Promise<void>) | null;
  /** Kotlin `ClipboardManager.setPrimaryClip(ClipData.newPlainText(book, excerpt))` 的端口。 */
  readonly copyText: (label: string, text: string) => Promise<void>;
  /** Kotlin `CreateDocument("image/png")` + `openOutputStream` 的端口。 */
  readonly saveImage: (fileName: string, bytes: Uint8Array) => Promise<void>;
  /** Kotlin `Intent.createChooser(ACTION_SEND, "导出阅读时刻")` 的端口。 */
  readonly shareImage: (fileName: string, bytes: Uint8Array, title: string) => Promise<void>;
  /**
   * 摘录卡片底色的强调色（Kotlin `colors.primary.toArgb()`）。
   * 默认 `MintPrimary`（`Color.kt:9-11` → `#059669`）。
   */
  readonly accentArgb?: number;
}

/** `Color.kt` 的 `MintPrimary` → `0xFF059669`。 */
const MINT_PRIMARY_ARGB = 0xff059669;

export function ReaderSelectionSheet(props: ReaderSelectionSheetProps): ReactNode {
  const { selection, onDismiss, onDictionary, copyText, saveImage, shareImage, book, chapter } = props;
  const onMark = props.onMark;
  const accent = props.accentArgb ?? MINT_PRIMARY_ARGB;

  /**
   * L108-110 `remember(selection) { TextFieldValue(passage, TextRange(start, end)) }` 的键。
   *
   * 用「passage + start + end」三个值而不是对象身份：宿主每帧都可能传一个内容相同的
   * 新对象，按身份比较会把用户拖出来的选区每帧抹掉一次。这三个值就是数据类
   * `ReaderTextSelection` 里参与选区的那三个（`sourceOffset` 不参与）。
   */
  const initialPassage = selection.passage;
  const initialStart = selection.start;
  const initialEnd = selection.end;
  const selectionKey = `${initialPassage}\u0000${String(initialStart)}\u0000${String(initialEnd)}`;

  /**
   * 用户拖手柄 / Shift 选出来的选区，连同它所属的 `selectionKey`。
   *
   * 存成「派生 + 覆写」而不是在 effect 里 `setRange`：Kotlin 的 `value` 有**两段**来源
   * —— `remember(selection)` 的初值、以及用户改选区后的值。React 侧同样两段：
   * 初值在渲染期派生（key 不符就是它），只有用户输入进 state。这样换 `selection`
   * 时派生值立刻跟着换，不必多渲染一帧，也不会踩 `react-hooks/set-state-in-effect`。
   */
  const [rememberedEdit, setRememberedEdit] = useState<{
    readonly key: string;
    readonly start: number;
    readonly end: number;
  } | null>(null);
  /**
   * L108-110 `remember(selection) { TextFieldValue(selection.passage, TextRange(selection.start, selection.end)) }`
   * 的**初值**：`TextFieldValue` 的构造函数会夹取越界区间，`initialSelectionRange` 是
   * 同一段夹取（+ 现算 `excerpt`）的唯一实现处。
   *
   * 这里单独抽出来，是为了让「打开时写进 DOM 的选区」和「`range` 的初值」用**同一个
   * 对象**：此前两处各自调 `selectionRangeOf(...)`，一旦有人只改一处（例如给 `range`
   * 加个夹取下限），DOM 上的手柄位置就会与按钮判定脱钩。
   */
  const initialRange = useMemo<SelectionRange>(
    () =>
      initialSelectionRange({
        passage: initialPassage,
        start: initialStart,
        end: initialEnd,
        sourceOffset: selection.sourceOffset,
      }),
    [initialEnd, initialPassage, initialStart, selection.sourceOffset],
  );
  /** L118-120 `val start = value.selection.min` / `val excerpt = value.text.substring(start, end)`。 */
  const range = useMemo<SelectionRange>(
    () =>
      rememberedEdit !== null && rememberedEdit.key === selectionKey
        ? selectionRangeOf(initialPassage, rememberedEdit)
        : initialRange,
    [initialPassage, initialRange, rememberedEdit, selectionKey],
  );
  const field = useRef<HTMLTextAreaElement>(null);
  const [note, setNote] = useState('');
  const [editing, setEditing] = useState(false);
  const [underline, setUnderline] = useState(false);
  const [working, setWorking] = useState(false);
  const [failed, setFailed] = useState(false);
  const [close, setClose] = useState(false);
  const afterExit = useRef<(() => void) | null>(null);

  /**
   * L108-110：`TextFieldValue(passage, TextRange(start, end))` 之后控件自身的选区就是
   * 那一段。这里只把**初值**写进 DOM（同步外部系统，不是派生 state）；
   * 用户后续拖手柄的读数由 `track` 收进 `rememberedEdit`，不再回写 DOM
   * （否则会和用户的手指抢选区）。
   */
  useLayoutEffect(() => {
    field.current?.setSelectionRange(initialRange.start, initialRange.end);
  }, [initialRange]);

  const excerpt = range.excerpt;
  const enabled = useMemo(() => selectionActionsEnabled(excerpt, working), [excerpt, working]);

  /**
   * L191-192 的选区同步：`select` 事件同时覆盖拖手柄（触摸）、Shift+方向键与全选；
   * `keyup` / `pointerup` 只是兜底（部分 WebView 在手柄松开时不再补发 `select`）。
   */
  const track = useCallback(
    (element: HTMLTextAreaElement) => {
      const live = { start: element.selectionStart, end: element.selectionEnd };
      const focused = element.ownerDocument.activeElement === element;
      const next = trackFieldSelection(range, live, focused);
      if (next.start === range.start && next.end === range.end) return;
      setRememberedEdit({ key: selectionKey, start: next.start, end: next.end });
    },
    [range, selectionKey],
  );

  /** L121-124 `fun exit(action) { afterExit = action; close = true }`。 */
  const exitWith = useCallback((action: () => void) => {
    afterExit.current = action;
    // Kotlin 先写 afterExit 再置 close；`close` 必须最后置位，
    // 否则退场动画期间 `afterExit` 还没落地（dismiss 会读到 null）。
    setClose(true);
  }, []);

  /** L180 `onDismissRequest = { onDismiss(); afterExit?.invoke() }`。 */
  const dismiss = useCallback(() => {
    const pending = afterExit.current;
    afterExit.current = dismissSequence(onDismiss, pending);
  }, [onDismiss]);

  /**
   * L149-178 `export(save)`。
   *
   * 分享分支照原文是 `exit { context.startActivity(chooser) }`：**先收面板，再起分享**。
   * 保存分支是 `pendingSave = file; saveFile.launch(...)`，等用户选完位置、写完才
   * `close = true`（L126-148），所以这里渲染完就直接请求关闭。
   *
   * 失败一律 `failed = true`（Kotlin `error = true`）。退出后（afterExit 里）的失败
   * Kotlin 侧根本没有 catch（异常会冒到 Activity），Web 侧降到 `console.warn`，
   * **不新造** Kotlin 没有的错误文案。
   */
  const exportCard = useCallback(
    async (save: boolean) => {
      setWorking(true);
      setFailed(false);
      try {
        const bytes = await renderExcerptCardPng({ book, chapter, excerpt, accentArgb: accent });
        if (save) {
          await saveImage(EXCERPT_FILE_NAME, bytes);
          setClose(true);
        } else {
          exitWith(() => {
            void shareImage(EXCERPT_FILE_NAME, bytes, tr('导出阅读时刻')).catch((error: unknown) => {
              console.warn('分享摘录图片失败', error);
            });
          });
        }
      } catch {
        setFailed(true);
      } finally {
        setWorking(false);
      }
    },
    [accent, book, chapter, excerpt, exitWith, saveImage, shareImage],
  );

  return (
    <ReaderSheet
      onDismissRequest={dismiss}
      requestDismiss={close}
      fitKeyboard
      grabber
      testId="reader-selection-sheet"
    >
      <div className="rsel">
        {/* L186-190 标题 + 关闭 */}
        <div className="rsel__head">
          <p className="rsel__title">{tr(selectionSheetTitle(editing))}</p>
          <WenkuIconButton
            symbol="Close"
            contentDescription={tr('关闭')}
            onClick={() => setClose(true)}
            size={40}
          />
        </div>

        {/* L191-192 只读选段（maxLines = 7；`readOnly` 不禁止改选区） */}
        <label className="rsel__field">
          <span className="rsel__field-label">{tr('选中文字')}</span>
          <textarea
            className="rsel__field-input"
            ref={field}
            readOnly
            rows={7}
            value={selection.passage}
            onSelect={(event) => track(event.currentTarget)}
            onKeyUp={(event) => track(event.currentTarget)}
            onPointerUp={(event) => track(event.currentTarget)}
          />
        </label>

        {/* L193-205 三按钮（全部 enabled = excerpt.isNotBlank()） */}
        <div className="rsel__row rsel__row--between">
          <button
            type="button"
            className="paper-btn paper-btn--outlined"
            disabled={!enabled.dictionary}
            onClick={() => exitWith(() => onDictionary(excerpt))}
          >
            {tr('查词')}
          </button>
          <button
            type="button"
            className="paper-btn paper-btn--outlined"
            disabled={!enabled.copy}
            onClick={() => {
              // L197-201：`clipboard?.setPrimaryClip(...)` 之后**无条件** `close = true`
              // （Kotlin 里剪贴板写不进去也不抛）。Web 端剪贴板可能被拒，同样收面板，
              // 只补一条日志，不新造 Kotlin 没有的错误位。
              void copyText(book, excerpt).then(
                () => setClose(true),
                (error: unknown) => {
                  console.warn('复制选段失败', error);
                  setClose(true);
                },
              );
            }}
          >
            {tr('复制')}
          </button>
          {onMark === null ? null : (
            <button
              type="button"
              className="paper-btn paper-btn--outlined"
              disabled={!enabled.editing}
              onClick={() => setEditing((prev) => !prev)}
            >
              {tr('添加批注')}
            </button>
          )}
        </div>

        {/* L206-221 批注编辑区 */}
        {editing && onMark !== null ? (
          <>
            <label className="rsel__field">
              <span className="rsel__field-label">{tr('笔记（可选）')}</span>
              <textarea
                className="rsel__field-input"
                rows={5}
                value={note}
                onChange={(event) => setNote(limitSelectionNote(event.target.value))}
              />
            </label>
            <div className="rsel__row">
              <button
                type="button"
                className="paper-btn paper-btn--outlined"
                aria-pressed={!underline}
                onClick={() => setUnderline(false)}
              >
                <span style={{ color: underline ? 'var(--rd-on-surface)' : 'var(--rd-primary)' }}>{tr('高亮')}</span>
              </button>
              <button
                type="button"
                className="paper-btn paper-btn--outlined"
                aria-pressed={underline}
                onClick={() => setUnderline(true)}
              >
                <span style={{ color: underline ? 'var(--rd-primary)' : 'var(--rd-on-surface)' }}>{tr('下划线')}</span>
              </button>
              <span className="rsel__spacer" />
              {/* L217-219：`exit { onMark(sourceOffset + start, sourceOffset + end, excerpt, note, underline) }`
                  —— 先收面板再落库，`enabled` 只看 `excerpt.isNotBlank()`（不搭 working）。 */}
              <button
                type="button"
                className="paper-btn paper-btn--outlined"
                disabled={!enabled.save}
                onClick={() => {
                  const payload = markPayload(selection, range, note, underline);
                  exitWith(() => {
                    void onMark(payload).catch((error: unknown) => {
                      // Kotlin 的 afterExit lambda 没有 catch（异常直接冒泡）；Web 侧
                      // 面板已退场，没有对应的错误位，因此只记日志、不新造文案。
                      console.warn('保存批注失败', error);
                    });
                  });
                }}
              >
                {tr('保存')}
              </button>
            </div>
          </>
        ) : null}

        <hr className="rsel__divider" />

        {/* L223-231 摘录图片（`isNotBlank() && !working`） */}
        <div className="rsel__row">
          <button
            type="button"
            className="paper-btn paper-btn--outlined"
            disabled={!enabled.share}
            onClick={() => void exportCard(false)}
          >
            {tr('分享摘录图片')}
          </button>
          <button
            type="button"
            className="paper-btn paper-btn--outlined"
            disabled={!enabled.saveImage}
            onClick={() => void exportCard(true)}
          >
            {tr('保存摘录图片')}
          </button>
          {working ? <span className="rsel__spinner" role="progressbar" aria-label={tr('处理中…')} /> : null}
        </div>

        {/* L232 */}
        {failed ? (
          <p className="rsel__error" role="alert">
            {tr(EXCERPT_FAILURE_MESSAGE)}
          </p>
        ) : null}
      </div>
      {/* 仅供 e2e 断言 `TextFieldValue.selection`（Kotlin 的 `value.selection.min/max`） */}
      <span hidden data-testid="reader-selection-range">{`${String(range.start)}-${String(range.end)}`}</span>
    </ReaderSheet>
  );
}
