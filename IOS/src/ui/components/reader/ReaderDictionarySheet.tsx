/**
 * `ui/reader/ReaderDictionarySheet.kt`（228 行）→ 本文件。
 *
 * 三段式词典面板：查词 / 从正文选词 / 管理离线词典。
 * 纯逻辑在 `@ui/reader/readerDictionarySheet`（pane 枚举、文案、防抖时长、状态分支）。
 *
 * Kotlin → TS 映射
 * ────────────────
 *   L51      `private enum class DictionaryPane { Lookup, Select, Manage }` → `DictionaryPane`
 *   L53-54   `ReaderDictionarySheet(passage, initialQuery = "", onDismiss)`   → props
 *   L56-68   本地状态（close / pane / query / 选区起点终点 / dictionaries / results / …）
 *   L70-84   `mutate(message, action)`：失败文案与 busy 收尾               → `mutate`
 *   L86-88   `picker = rememberLauncherForActivityResult(OpenMultipleDocuments())`
 *   L89-91   `LaunchedEffect(store) { mutate("无法读取词典库", store::list) }`
 *   L92-107  `LaunchedEffect(query, dictionaries, busy)`：`delay(180)` 后查词
 *   L109-111 `WenkuSheetDialog(onDismissRequest, requestDismiss = close, fitKeyboard = true)`
 *   L110     `BackHandler(enabled = pane != Lookup) { pane = Lookup }`
 *   L112     `Column(fillMaxWidth, heightIn max 620.dp, padding(start 20, end 20, bottom 14))`
 *   L113-123 标题行（非 Lookup 时有返回键）+ 关闭
 *   L124-127 错误文案（liveRegion = Polite）
 *   L128     `if (busy) LinearProgressIndicator`
 *   L129-140 `AnimatedContent(pane, fadeIn togetherWith fadeOut)`
 *   L142-185 Lookup：输入框 / 「从正文选词」/「管理词典」/ 结果列表 / 「用有道在线查词」
 *   L186-198 Select：说明 + 只读选段 + 「查询选中文字」
 *            —— `TextFieldValue.selection` 落到 textarea 的真实选区（`onSelect` 等），
 *            `enabled = !selection.collapsed`，点击时只取 `substring(start, end)`。
 *   L199-223 Manage：说明 + 「导入词典」+ 词典行（启用/停用 + 删除 + 确认删除）
 *
 * 判空口径：Kotlin 的 `query.isBlank()` / `passage.isNotBlank()` 走
 * `Char.isWhitespace()`（= Java `Character.isWhitespace || isSpaceChar`），与 JS 的
 * `trim()` / `/\s/` **两个方向都不同**：
 *   · `\uFEFF`（BOM）：JS 当空白、Kotlin **不** —— 只含一个 BOM 的查词串在 Android 上
 *     会去查词、会亮「用有道在线查词」，用 `query.trim() !== ''` 却全判成空；
 *   · `\u001C`-`\u001F`（文件/组/记录/单元分隔符）：Kotlin 当空白、JS **不**。
 * 所以本文件一律走 `@ui/reader/readerSelection` 的 `isBlankLikeKotlin` /
 * `trimLikeKotlin`（与 `dictionaryResultsState` 同一张码点表）：
 *   L95  `if (query.isBlank() || …) return@LaunchedEffect` → 防抖 `eligible`
 *   L152 `enabled = passage.isNotBlank()`                  → 「从正文选词」disabled
 *   L162 `query.isBlank() -> Unit`                         → `dictionaryResultsState`
 *   L176 `if (query.isNotBlank())`                         → 有道按钮可见性
 *   L179 `.appendQueryParameter("q", query.trim())`        → 有道 URL 的 q
 *
 * 为什么状态都「派生」而不是「在 effect 里 setState」
 * ──────────────────────────────────────────────
 * Kotlin 的 `LaunchedEffect(query, dictionaries, busy)` 每次键变化都先
 * `results = null; loading = false` 再起协程。React 里等价写法是「用请求键派生」：
 * 结果缓存带一个 key，key 与当前键不同即视为「尚未落定」（`loading = true`、
 * `results = null`），落定后才写 state。这样既保持 Kotlin 的时序语义（旧结果立刻消失、
 * 新结果到达才显示），又不违反 `react-hooks/set-state-in-effect`。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';

import { tr } from '@core/i18n';
import type { DictionaryResult, OfflineDictionary, ReaderDictionaryStore } from '@core/data/readerDictionaryStore';
import { WenkuIconButton, WenkuPillButton } from '@ui/components/wenku/WenkuGlass';
import { ReaderSheet } from './ReaderSheet';
import {
  DICTIONARY_LOOKUP_DEBOUNCE_MS,
  DICTIONARY_PANES,
  DICTIONARY_QUERY_LIMIT,
  DICTIONARY_SELECTION_LIMIT,
  DICTIONARY_SELECT_HINT,
  DICTIONARY_SELECT_QUERY,
  DICTIONARY_MANAGE_HINT,
  DICTIONARY_IMPORT_LABEL,
  DICTIONARY_IMPORT_FAILURE,
  DICTIONARY_EMPTY_HINT,
  DICTIONARY_MISSING_HINT,
  DICTIONARY_ONLINE_QUERY,
  YOUDao_SEARCH_URL,
  dictionaryEnableLabel,
  dictionaryPaneTitle,
  dictionaryPlaceholder,
  dictionaryResultsState,
  queryFromSelection,
  selectionQueryEnabled,
} from '@ui/reader/readerDictionarySheet';
import type { DictionaryPane } from '@ui/reader/readerDictionarySheet';
import { isBlankLikeKotlin, trimLikeKotlin } from '@ui/reader/readerSelection';
import '../../../styles/readerDictionarySheet.css';

export interface ReaderDictionarySheetProps {
  readonly store: ReaderDictionaryStore;
  /** L54 `passage: String`（从正文带过来的选段）。 */
  readonly passage: string;
  /** L54 `initialQuery = ""`。 */
  readonly initialQuery?: string;
  readonly onDismiss: () => void;
  /** L86-88 `OpenMultipleDocuments()` 的端口。 */
  readonly pickFiles: () => Promise<readonly { readonly name: string; readonly bytes: Uint8Array }[]>;
  /** L178-182 `Intent(ACTION_VIEW, dict.youdao.com/search?q=…)` 的端口。 */
  readonly openExternal: (url: string) => Promise<void>;
}

/** 一次查词的落定结果（`key` 用于区分「当前查询」与「上一次查询」）。 */
interface LookupSettled {
  readonly key: string;
  readonly results: readonly DictionaryResult[];
  readonly failed: boolean;
}

/**
 * L62 `remember(passage) { mutableStateOf(TextFieldValue(passage.take(1200))) }` 的
 * `TextFieldValue.selection`：记录**来源**（passage + pane）与锚点。
 *
 * 带上 `key` 是为了让「换段 / 换 tab」自动作废旧选区 —— 派生时 key 不同即视为
 * `TextRange.Zero`（折叠），等价于 Kotlin 里 `remember(passage)` 重建状态。
 */
interface SelectionAnchor {
  readonly key: string;
  readonly start: number;
  readonly end: number;
}

const COLLAPSED_SELECTION = { start: 0, end: 0 } as const;

export function ReaderDictionarySheet(props: ReaderDictionarySheetProps): ReactNode {
  const { store } = props;
  const [close, setClose] = useState(false);
  const [pane, setPane] = useState<DictionaryPane>(DICTIONARY_PANES.Lookup);
  const [query, setQuery] = useState(trimLikeKotlin(props.initialQuery ?? '').slice(0, DICTIONARY_QUERY_LIMIT));
  /** L62 `passage.take(1200)`：只读选段是**派生**的，正文一变自动重建。 */
  const selectionText = props.passage.slice(0, DICTIONARY_SELECTION_LIMIT);
  /** L194 的 `TextRange`：`null` = `TextRange.Zero`（尚未选/已作废）。 */
  const [anchor, setAnchor] = useState<SelectionAnchor | null>(null);
  const selectionField = useRef<HTMLTextAreaElement>(null);
  const [dictionaries, setDictionaries] = useState<readonly OfflineDictionary[]>([]);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [settled, setSettled] = useState<LookupSettled | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);

  /**
   * 选区的「来源键」：正文 + 当前 tab。任一变化都让旧 `TextRange` 作废
   * （Kotlin 的 `remember(passage)` 重建 `TextFieldValue`；切 tab 会重挂 Select 段）。
   */
  const selectionKey = `${props.passage}\u0000${pane}`;
  const range = anchor !== null && anchor.key === selectionKey ? anchor : COLLAPSED_SELECTION;
  /** L197 `enabled = !selectedText.selection.collapsed`。 */
  const selectionEnabled = selectionQueryEnabled(range.start, range.end);

  /**
   * 读取 textarea 的真实选区。`select` 事件同时覆盖拖拽手柄（触摸）、
   * Shift+方向键与全选（键盘 / Cmd-A），所以三种输入只需要这一个入口。
   */
  const trackSelection = useCallback(
    (field: HTMLTextAreaElement) => {
      const start = Math.min(Math.max(field.selectionStart, 0), selectionText.length);
      const end = Math.min(Math.max(field.selectionEnd, start), selectionText.length);
      /**
       * 点「查询选中文字」会让 textarea 失焦，部分内核在 `click` 之前先发一次
       * 「选区折叠成 0-0」的 `select`：照收就会把按钮当场禁用、点击丢失。
       * 因此**失焦时**的折叠不算用户取消选区；只有在 textarea 自己还是焦点时
       * 折叠（点空白处 / 方向键）才承认 —— 那正是 Kotlin 里 `TextRange.Zero`。
       */
      if (start === end && field.ownerDocument.activeElement !== field) return;
      setAnchor((previous) =>
        previous !== null &&
        previous.key === selectionKey &&
        previous.start === start &&
        previous.end === end
          ? previous
          : { key: selectionKey, start, end },
      );
    },
    [selectionKey, selectionText.length],
  );

  // Kotlin 的选区只存在于 Select 段的 `TextFieldValue` 里；每次进出该 tab 都重新开始
  // （两个入口分别在「从正文选词」按钮与标题行的返回键里清 `anchor`）。
  // 正文或 tab 一变，`selectionKey` 随之变化：DOM 里可能还留着指向旧文本的选区，
  // 这里显式折叠（只动 DOM，不写 state —— 派生值已经视为 `TextRange.Zero`）。
  useEffect(() => {
    selectionField.current?.setSelectionRange(0, 0);
  }, [selectionKey]);

  /** L70-84 `mutate(message, action)`。 */
  const mutate = useCallback(async (message: string, action: () => Promise<OfflineDictionary[]>) => {
    setBusy(true);
    setError(null);
    try {
      setDictionaries(await action());
    } catch {
      setError(message);
    } finally {
      setBusy(false);
    }
  }, []);

  // L89-91 `LaunchedEffect(store) { mutate("无法读取词典库", store::list) }`
  useEffect(() => {
    void store
      .list()
      .then((found) => {
        setDictionaries(found);
      })
      .catch(() => {
        setError('无法读取词典库');
      })
      .finally(() => {
        setBusy(false);
      });
  }, [store]);

  // L92-107 的键：`query, dictionaries, busy`（Kotlin 的 LaunchedEffect 键）
  const lookupKey = useMemo(() => {
    const flags = dictionaries.map((item) => (item.enabled ? '1' : '0')).join('');
    return `${query}\u0000${flags}\u0000${busy ? '1' : '0'}`;
  }, [busy, dictionaries, query]);

  useEffect(() => {
    // L95 `if (query.isBlank() || …) return@LaunchedEffect`：Kotlin 空白集，不是 `trim()`。
    const eligible = !isBlankLikeKotlin(query) && dictionaries.some((item) => item.enabled) && !busy;
    if (!eligible) return undefined;
    const key = lookupKey;
    const timer = setTimeout(() => {
      void store
        .lookup(query)
        .then((found) => {
          setSettled({ key, results: found, failed: false });
        })
        .catch(() => {
          setSettled({ key, results: [], failed: true });
          setError('无法读取词典释义');
        });
    }, DICTIONARY_LOOKUP_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [busy, dictionaries, lookupKey, query, store]);

  // 派生版 `eligible`（L95 同一判据）：`loading` 与结果区都从它长出来。
  const eligible = !isBlankLikeKotlin(query) && dictionaries.some((item) => item.enabled) && !busy;
  const current = settled !== null && settled.key === lookupKey ? settled : null;
  const loading = eligible && current === null;
  const results = current === null ? null : current.results;
  const state = dictionaryResultsState({ busy, dictionaries, query, loading, results });

  return (
    <ReaderSheet
      onDismissRequest={props.onDismiss}
      requestDismiss={close}
      fitKeyboard
      grabber
      testId="reader-dictionary-sheet"
    >
      <div className="rdict">
        {/* L113-123 标题行 */}
        <div className="rdict__head">
          {pane === DICTIONARY_PANES.Lookup ? null : (
            <WenkuIconButton
              symbol="Back"
              contentDescription={tr('返回')}
              onClick={() => {
                setAnchor(null);
                setPane(DICTIONARY_PANES.Lookup);
              }}
              size={40}
            />
          )}
          <p className="rdict__title">{tr(dictionaryPaneTitle(pane))}</p>
          <WenkuIconButton symbol="Close" contentDescription={tr('关闭')} onClick={() => setClose(true)} size={40} />
        </div>

        {/* L124-127 */}
        {error === null ? null : (
          <p className="rdict__error" role="status" aria-live="polite">
            {tr(error)}
          </p>
        )}
        {/* L128 */}
        {busy ? <div className="rdict__progress" role="progressbar" aria-label={tr('加载中')} /> : null}

        {/* L129-140 `AnimatedContent(pane)` —— 淡入淡出（reduced motion 时无动画） */}
        <div className="rdict__pane" data-pane={pane}>
          {pane === DICTIONARY_PANES.Lookup ? (
            <>
              <label className="rdict__field">
                <span className="rdict__field-label">{tr(dictionaryPlaceholder())}</span>
                <input
                  className="rdict__field-input"
                  type="search"
                  enterKeyHint="search"
                  value={query}
                  onChange={(event) => {
                    setQuery(event.target.value.slice(0, DICTIONARY_QUERY_LIMIT));
                    setError(null);
                  }}
                />
              </label>
              {/* L151 `enabled = passage.isNotBlank()`：判空走 Kotlin 空白集，不是 JS `trim()`。 */}
              <div className="rdict__row">
                <button
                  type="button"
                  className="paper-btn paper-btn--outlined"
                  disabled={isBlankLikeKotlin(selectionText)}
                  onClick={() => {
                    setAnchor(null);
                    setPane(DICTIONARY_PANES.Select);
                  }}
                >
                  {tr('从正文选词')}
                </button>
                <button
                  type="button"
                  className="paper-btn paper-btn--outlined"
                  onClick={() => setPane(DICTIONARY_PANES.Manage)}
                >
                  {tr('管理词典')}
                </button>
              </div>

              <div className="rdict__list">
                {state === 'loading' ? (
                  <div className="rdict__progress" role="progressbar" aria-label={tr('加载中')} />
                ) : null}
                {state === 'empty' ? <p className="rdict__hint">{tr(DICTIONARY_EMPTY_HINT)}</p> : null}
                {state === 'missing' ? <p className="rdict__hint">{tr(DICTIONARY_MISSING_HINT)}</p> : null}
                {state === 'results'
                  ? (results ?? []).map((result, index) => (
                      <div className="rdict__result" key={`${result.dictionary}-${String(index)}`}>
                        <hr className="rdict__divider" />
                        <p className="rdict__result-source">{result.dictionary}</p>
                        <p className="rdict__result-word">{result.word}</p>
                        <p className="rdict__result-definition" data-selectable="true">
                          {result.definition}
                        </p>
                      </div>
                    ))
                  : null}
              </div>

              {/* L176 `if (query.isNotBlank())`：只含 BOM 的查询在 Android 上仍然亮着。 */}
              {isBlankLikeKotlin(query) ? null : (
                <WenkuPillButton
                  text={tr(DICTIONARY_ONLINE_QUERY)}
                  primary={false}
                  symbol="Search"
                  onClick={() => {
                    const url = `${YOUDao_SEARCH_URL}${encodeURIComponent(trimLikeKotlin(query))}`;
                    void props.openExternal(url).catch(() => setError('无法打开浏览器'));
                  }}
                />
              )}
            </>
          ) : null}

          {pane === DICTIONARY_PANES.Select ? (
            <>
              <p className="rdict__hint">{tr(DICTIONARY_SELECT_HINT)}</p>
              {/*
                L188-190 `OutlinedTextField(selectedText, { selectedText = it }, readOnly = true, maxLines = 10)`。
                Web 的 `TextFieldValue.selection` 就是 textarea 自己的选区，因此
                `onSelect`（拖手柄 / Shift+方向键 / 全选）即唯一的真相来源；
                `onKeyUp` / `onPointerUp` / `onTouchEnd` 只是兜底 —— 有的 WebView 在
                拖动结束时不会再补发 `select`。
              */}
              <textarea
                ref={selectionField}
                className="rdict__field-input rdict__field-input--multi"
                readOnly
                rows={10}
                value={selectionText}
                onSelect={(event) => trackSelection(event.currentTarget)}
                onKeyUp={(event) => trackSelection(event.currentTarget)}
                onPointerUp={(event) => trackSelection(event.currentTarget)}
                onTouchEnd={(event) => trackSelection(event.currentTarget)}
                onKeyDown={(event) => {
                  // 键盘全选：先落到 DOM，再立即记账（不 preventDefault，保留平台行为）。
                  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a') {
                    const field = event.currentTarget;
                    field.setSelectionRange(0, selectionText.length);
                    trackSelection(field);
                  }
                }}
              />
              <WenkuPillButton
                text={tr(DICTIONARY_SELECT_QUERY)}
                symbol="Search"
                enabled={selectionEnabled}
                onClick={() => {
                  // L193-196：只取 `selection` 覆盖的那一段，trim + take(120)。
                  // 读本次渲染已记账的 `range`（与 `enabled` 同源），不重新读 DOM：
                  // 点按钮时 WebView 可能已把焦点/选区移走，重读会拿到折叠的 0-0。
                  setQuery(queryFromSelection(selectionText, range.start, range.end));
                  setError(null);
                  setAnchor(null);
                  setPane(DICTIONARY_PANES.Lookup);
                }}
              />
            </>
          ) : null}

          {pane === DICTIONARY_PANES.Manage ? (
            <>
              <p className="rdict__hint">{tr(DICTIONARY_MANAGE_HINT)}</p>
              <button
                type="button"
                className="paper-btn paper-btn--outlined"
                disabled={busy}
                onClick={() => {
                  void props
                    .pickFiles()
                    .then(async (files) => {
                      if (files.length === 0) return;
                      await mutate(DICTIONARY_IMPORT_FAILURE, () => store.import(files));
                    })
                    .catch(() => setError('无法打开文件选择器'));
                }}
              >
                {tr(DICTIONARY_IMPORT_LABEL)}
              </button>
              <div className="rdict__list">
                {dictionaries.map((dictionary) => (
                  <div className="rdict__entry" key={dictionary.id}>
                    <hr className="rdict__divider" />
                    <div className="rdict__entry-row">
                      <span className="rdict__entry-name">{dictionary.name}</span>
                      <button
                        type="button"
                        className="paper-btn paper-btn--outlined"
                        disabled={busy}
                        onClick={() => {
                          void mutate('无法更新词典', () => store.enable(dictionary.id, !dictionary.enabled));
                        }}
                      >
                        {tr(dictionaryEnableLabel(dictionary.enabled))}
                      </button>
                      <WenkuIconButton
                        symbol="Delete"
                        contentDescription={tr('删除')}
                        enabled={!busy}
                        size={40}
                        onClick={() => setConfirmId((prev) => (prev === dictionary.id ? null : dictionary.id))}
                      />
                      {confirmId === dictionary.id ? (
                        <button
                          type="button"
                          className="paper-btn paper-btn--outlined"
                          disabled={busy}
                          onClick={() => {
                            setConfirmId(null);
                            void mutate('无法删除词典', () => store.remove(dictionary.id));
                          }}
                        >
                          {tr('确认删除')}
                        </button>
                      ) : null}
                    </div>
                  </div>
                ))}
              </div>
            </>
          ) : null}
        </div>
      </div>
      <span hidden data-testid="reader-dictionary-pane">
        {pane}
      </span>
    </ReaderSheet>
  );
}
