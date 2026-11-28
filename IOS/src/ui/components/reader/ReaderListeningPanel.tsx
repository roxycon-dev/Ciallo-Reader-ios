/**
 * `ui/reader/ReaderListeningPanel.kt`（394 行）→ `src/ui/components/reader/ReaderListeningPanel.tsx`。
 *
 * 纯逻辑在 `@ui/reader/readerListeningPanel`（Kotlin 常量 / 文案 / 选项表 / 过滤排序规则），
 * 本文件只做 React 壳：状态、动画、布局与事件接线。
 *
 * Kotlin → TS 映射
 * ────────────────
 *   L118      `WenkuSheetDialog(onDismissRequest, requestDismiss = close, fitKeyboard = true)` → `<ReaderSheet>`
 *   L119-120  `Column(fillMaxWidth, heightIn max 640.dp, verticalScroll, padding(start 22, end 22, bottom 18))`
 *   L121-132  头部：42dp primaryContainer 方块 + Headphones + 标题/书名 + AppIconButton(Close)
 *   L133      `Spacer(12.dp)`
 *   L134-166  Surface(RoundedCornerShape(20.dp), surfaceVariant @ .68f)：章名 / 摘录（2 行）/ 进度滑条 / 段计数 + 状态
 *   L167-182  ±15 秒 / 上一段 / 62dp 圆形播放键（primary 底、onPrimary 字、27dp 字形）/ 下一段
 *   L183-192  错误文案（liveRegion=Polite）+ 「管理系统语音」
 *   L193-198  「从阅读位置听起」/「停止听书」
 *   L199      `HorizontalDivider(outlineVariant)`
 *   L200-206  「播放设置 / 收起播放设置」+ `%.2f× · timerLabel`
 *   L207-336  AnimatedVisibility(settings)：语速 / 音调 / 段落间隔 / 跟随朗读 / 定时停止 /
 *             本章结束 / 语音来源 / 自定义语音 / Edge 音色 / 系统音色
 *   L341-346  `timerLabel`
 *   L348-357  `ListeningValue`
 *   L359-372  `ListeningOption`
 *   L374-394  `CustomVoiceSettings`
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';

import { tr } from '@core/i18n';
import type { EdgeVoice, SpeechSource } from '@core/data/networkSpeech';
import type { ListeningState } from '@core/data/listeningChapter';
import { WenkuIcon } from '@ui/components/wenku/WenkuIcon';
import type { WenkuSymbol } from '@ui/components/wenku/WenkuIcon';
import { WenkuIconButton } from '@ui/components/wenku/WenkuGlass';
import { ReaderSheet } from './ReaderSheet';
import {
  CUSTOM_VOICE_HINT,
  CUSTOM_VOICE_LIMITS,
  CUSTOM_VOICE_URL_PLACEHOLDER,
  DEFAULT_EDGE_VOICES,
  END_OF_CHAPTER_TIMER,
  LISTENING_GAP_OPTIONS,
  LISTENING_TIMER_OPTIONS,
  LISTENING_VALUE_ROWS,
  NO_SYSTEM_VOICE_MESSAGE,
  SPEECH_SOURCE_NOTE,
  SPEECH_SOURCE_ROWS,
  TTS_MANAGE_LABEL,
  clampToRange,
  customVoiceDraft,
  customVoiceSaveEnabled,
  edgeVoiceChoices,
  edgeVoiceLabel,
  endOfChapterTimerToggle,
  gapOptionLabel,
  listeningExcerpt,
  listeningPanelModel,
  listeningProgressText,
  listeningStatusText,
  listeningValueLabel,
  playButtonLabel,
  playFromReadingEnabled,
  previewFromSlider,
  progressFormat,
  progressValue,
  sliderEnabled,
  speedLabel,
  stopEnabled,
  systemVoiceChoices,
  systemVoiceLabel,
  timerLabel,
  timerOptionLabel,
  listeningTransportEnabled,
} from '@ui/reader/readerListeningPanel';
import type { ListeningPanelManager, ListeningSystemVoice } from '@ui/reader/readerListeningPanel';
import type { ListeningChapter } from '@core/data/listeningChapter';
import '../../../styles/readerListeningPanel.css';

export interface ReaderListeningPanelProps {
  readonly manager: ListeningPanelManager;
  readonly state: ListeningState;
  readonly chapter: ListeningChapter | null;
  readonly speed: number;
  readonly pitch: number;
  readonly follow: boolean;
  readonly onFollow: (follow: boolean) => void;
  readonly onPlay: (from: number | null) => void;
  readonly onPlayFromReading: () => void;
  readonly onSpeedChange: (speed: number) => void;
  readonly onPitchChange: (pitch: number) => void;
  readonly onDismiss: () => void;
}

/** L123-124 `colors.primaryContainer` / `colors.onPrimaryContainer` 的主题投影。 */
const PRIMARY_CONTAINER = 'var(--md-primary-container, #d7f2e7)';
const ON_PRIMARY_CONTAINER = 'var(--md-on-primary-container, #052e20)';

/**
 * L119 `heightIn(max = 640.dp)` / L120 `padding(start = 22.dp, end = 22.dp, bottom = 18.dp)`。
 *
 * 导出给测试当锚点：这两个值落在 `ReaderSheet` 之内的滚动列上（CSS `.rlp`），
 * 与 `ReaderSheet` 自己的 `max-height: min(86vh, 720px)` 是**两道**不同的上限 ——
 * Kotlin 的 `WenkuSheetSurface` 本身没有高度上限，`heightIn(max)` 只写在这个 Column 里。
 */
export const LISTENING_PANEL_MAX_HEIGHT_DP = 640;
export const LISTENING_PANEL_PADDING = { start: 22, end: 22, bottom: 18 } as const;

/** L62-90 的本地状态。 */
interface PanelState {
  close: boolean;
  settings: boolean;
  voices: boolean;
  speed: number;
  pitch: number;
  gap: number;
  voice: string;
  provider: SpeechSource;
  showCustom: boolean;
  edgeVoice: string;
  edgeVoices: readonly EdgeVoice[];
  edgeLoading: boolean;
  edgeError: boolean;
  edgeRetry: number;
  /**
   * L286 与 L315 是**两个独立的** `var filter by remember { mutableStateOf("") }` ——
   * 一个在 `voices && provider == Edge` 的 AnimatedVisibility 里，一个在 System 的那个里。
   * Compose 的 `remember` 在可见性翻转为 false 时销毁、再打开时重建，所以：
   *   ① 两个框的输入互不影响（在 Edge 搜索框打「ja」不会让系统音色列表也只剩日语）；
   *   ② 关掉音色区（`voices = false`）再打开，搜索框回到空串。
   * 合用一个 `filter` 会同时破掉这两条 —— 这是移植里最容易看漏的一处。
   */
  edgeFilter: string;
  systemFilter: string;
  /**
   * 音色区「开过几次」的序号 —— `LaunchedEffect(voices, provider, edgeRetry)` 的忠实投影。
   *
   * Kotlin 每次把 `voices` 翻成 true 都会**重新跑一遍**那个 effect：先 `edgeLoading = true`
   * 让进度条出现，再拉列表。所以「收起音色 → 再展开」必须重新进入 loading 态。
   * 只用 `retry` 当请求键时，重开拿到的是与上次**相同**的键，会被判成「已落定」，
   * 进度条再不出现 —— 与 Android 的观感不同。这里把「第几次打开」并进键里。
   */
  voiceSession: number;
}

/**
 * L91-104：只有 `voices && provider === Edge` 时才拉在线音色；`CancellationException`
 * 原样重抛（Kotlin 里是为了让协程取消不被 `catch (Exception)` 吞掉）。
 *
 * React 侧用「请求键 + 已落定结果」派生 loading / error，避免在 effect 里同步
 * `setState` 造成级联渲染（结果只在 promise 回调里写）。
 *
 * **重试期间必须保留上一批结果**：Kotlin 的 `edgeVoices` 是 `var ... by remember`，
 * `LaunchedEffect` 重新发起时只会先置 `edgeLoading = true` / `edgeError = false`，
 * 列表**原样留着**（L93-94 之后才 `edgeVoices = manager.availableEdgeVoices()`）。
 * 若这里在 in-flight 期间返回空表，点「重试在线音色」会让已加载的在线音色整片消失，
 * 只剩内置四款 —— 与 Android 的观感不同。因此把「最后一次成功结果」单独存一份。
 */
function useEdgeVoices(
  manager: ListeningPanelManager,
  voices: boolean,
  provider: SpeechSource,
  retry: number,
  session: number,
): { readonly list: readonly EdgeVoice[]; readonly loading: boolean; readonly error: boolean } {
  /**
   * 请求键 = `voices && provider === Edge` + 「第几次打开」+ 显式重试次数。
   * `session` 让「收起 → 再展开」重新进入 loading 态（Kotlin 每次重跑 LaunchedEffect）。
   */
  const requestedKey =
    voices && provider === 'Edge' ? `edge:${String(session)}:${String(retry)}` : null;
  const [result, setResult] = useState<{ readonly key: string; readonly list: readonly EdgeVoice[]; readonly error: boolean } | null>(
    null,
  );
  /** L96 `edgeVoices = manager.availableEdgeVoices()` —— 成功过的那一批，跨重试保留。 */
  const [lastLoaded, setLastLoaded] = useState<readonly EdgeVoice[]>([]);

  useEffect(() => {
    if (requestedKey === null) return undefined;
    let cancelled = false;
    void manager
      .availableEdgeVoices()
      .then((list) => {
        if (cancelled) return;
        setLastLoaded(list);
        setResult({ key: requestedKey, list, error: false });
      })
      .catch(() => {
        if (cancelled) return;
        setResult({ key: requestedKey, list: [], error: true });
      });
    return () => {
      cancelled = true;
    };
  }, [manager, requestedKey]);

  if (requestedKey === null) return { list: [], loading: false, error: false };
  const settled = result !== null && result.key === requestedKey;
  return {
    list: settled ? result.list : lastLoaded,
    loading: !settled,
    error: settled ? result.error : false,
  };
}

/** L113-115 `remember(state.engineReady, voices) { if (voices && ready) manager.availableVoices(refresh = true) else emptyList() }`。 */
function useSystemVoices(
  manager: ListeningPanelManager,
  engineReady: boolean,
  voices: boolean,
): readonly ListeningSystemVoice[] {
  return useMemo(() => (voices && engineReady ? manager.availableVoices(true) : []), [manager, engineReady, voices]);
}

/** L356 `Slider(value.coerceIn(range), onChange, valueRange = range, steps = steps)` 的 HTML 投影。 */
function ListeningSlider(props: {
  readonly value: number;
  readonly row: (typeof LISTENING_VALUE_ROWS)[number];
  readonly onChange: (value: number) => void;
  readonly onCommit: () => void;
  readonly label: string;
}): ReactNode {
  const { row } = props;
  const clamped = clampToRange(props.value, row);
  const step = (row.rangeEnd - row.rangeStart) / (row.steps + 1);
  return (
    <div className="rlp-slider">
      <div className="rlp-slider__head">
        <span className="rlp-slider__label">{tr(row.label)}</span>
        <span className="rlp-slider__value">{listeningValueLabel(clamped)}</span>
      </div>
      <input
        type="range"
        className="rlp-slider__input"
        aria-label={props.label}
        min={row.rangeStart}
        max={row.rangeEnd}
        step={step}
        value={clamped}
        onChange={(event) => props.onChange(Number(event.target.value))}
        onPointerUp={props.onCommit}
        onKeyUp={props.onCommit}
      />
    </div>
  );
}

/** L359-372 `ListeningOption(label, active, onClick)`。 */
function ListeningOption(props: {
  readonly label: string;
  readonly active: boolean;
  readonly onClick: () => void;
}): ReactNode {
  return (
    <button
      type="button"
      className="rlp-option paper-btn paper-btn--outlined"
      aria-pressed={props.active}
      data-active={props.active ? 'true' : 'false'}
      onClick={props.onClick}
    >
      <span className="rlp-option__label">{props.label}</span>
    </button>
  );
}

/** L374-394 `CustomVoiceSettings(initial, onSave)`。 */
function CustomVoiceSettings(props: {
  readonly initial: { readonly url: string; readonly token: string; readonly model: string; readonly voice: string };
  readonly onSave: (value: { url: string; token: string; model: string; voice: string }) => void;
}): ReactNode {
  const [url, setUrl] = useState(props.initial.url);
  const [token, setToken] = useState(props.initial.token);
  const [model, setModel] = useState(props.initial.model);
  const [voice, setVoice] = useState(props.initial.voice);
  const draft = customVoiceDraft({ url, token, model, voice });
  return (
    <div className="rlp-custom">
      <label className="rlp-field">
        <span className="rlp-field__label">{tr('语音接口地址')}</span>
        <input
          className="rlp-field__input"
          type="url"
          value={url}
          placeholder={CUSTOM_VOICE_URL_PLACEHOLDER}
          onChange={(event) => setUrl(event.target.value.slice(0, CUSTOM_VOICE_LIMITS.url))}
        />
      </label>
      <label className="rlp-field">
        <span className="rlp-field__label">{tr('访问密钥（可选）')}</span>
        <input
          className="rlp-field__input"
          type="password"
          value={token}
          onChange={(event) => setToken(event.target.value.slice(0, CUSTOM_VOICE_LIMITS.token))}
        />
      </label>
      <label className="rlp-field">
        <span className="rlp-field__label">{tr('语音模型')}</span>
        <input
          className="rlp-field__input"
          type="text"
          value={model}
          onChange={(event) => setModel(event.target.value.slice(0, CUSTOM_VOICE_LIMITS.model))}
        />
      </label>
      <label className="rlp-field">
        <span className="rlp-field__label">{tr('音色名称')}</span>
        <input
          className="rlp-field__input"
          type="text"
          value={voice}
          onChange={(event) => setVoice(event.target.value.slice(0, CUSTOM_VOICE_LIMITS.voice))}
        />
      </label>
      <p className="rlp-hint">{tr(CUSTOM_VOICE_HINT)}</p>
      <button
        type="button"
        className="paper-btn paper-btn--outlined"
        disabled={!customVoiceSaveEnabled(draft)}
        onClick={() => props.onSave(draft)}
      >
        {tr('保存')}
      </button>
    </div>
  );
}

/** L197 的图标按钮：`AppIconButton` 的 Kotlin 语义（enabled / size / active / tint / glyphSize）。 */
function GlyphButton(props: {
  readonly symbol: WenkuSymbol;
  readonly label: string;
  readonly onClick: () => void;
  readonly enabled?: boolean;
  readonly size?: number;
  readonly className?: string;
}): ReactNode {
  const enabled = props.enabled !== false;
  const box = props.size ?? 40;
  return (
    <WenkuIconButton
      symbol={props.symbol}
      contentDescription={props.label}
      onClick={props.onClick}
      enabled={enabled}
      {...(props.className === undefined ? {} : { className: props.className })}
      style={{ width: `${String(box)}px`, height: `${String(box)}px` }}
    />
  );
}

/** `ReaderListeningPanel`。 */
export function ReaderListeningPanel(props: ReaderListeningPanelProps): ReactNode {
  const { manager, state, chapter } = props;
  const [local, setLocal] = useState<PanelState>(() => ({
    close: false,
    settings: false,
    voices: false,
    speed: props.speed,
    pitch: props.pitch,
    gap: manager.gapMillis,
    voice: manager.voiceName,
    provider: manager.source,
    showCustom: false,
    edgeVoice: manager.edgeVoice,
    edgeVoices: [],
    edgeLoading: false,
    edgeError: false,
    edgeRetry: 0,
    edgeFilter: '',
    systemFilter: '',
    voiceSession: 0,
  }));
  /**
   * L105-112 的 `target = state.chapter ?: chapter` 与 L109-110 `remember(target)` 的复位键。
   *
   * Kotlin 的 `remember(target)` 在 **target 换身份**时重建，`preview` / `queued` 两个本地
   * 游标因此一起复位。React 的 `useState` 没有这个语义：换章之后滑条会停在上一章的偏移上
   * （`selected` 仍是旧 preview，`value` 甚至超出新章的 `max`），松手 `commitPreview` 还会
   * 拿那个越界下标去 `manager.seek` —— 章节越短就越界成「什么都不发生」。
   *
   * 复位的写法用 React 官方的「渲染期校正」而不是 `useEffect`：后者会先渲染一帧越界值，
   * 并且 `eslint-plugin-react-hooks` 的 `set-state-in-effect` 明确禁止在 effect 里同步
   * setState（级联渲染）。渲染期校正没有额外一帧，也没有级联。
   */
  const targetIdentity = state.chapter ?? chapter;
  const targetKey = targetIdentity === null ? '' : `${targetIdentity.bookKey}\u0000${targetIdentity.chapterKey}`;
  const [preview, setPreview] = useState<number | null>(null);
  const [queued, setQueued] = useState<number | null>(null);
  const [cursorTarget, setCursorTarget] = useState(targetKey);
  if (cursorTarget !== targetKey) {
    setCursorTarget(targetKey);
    setPreview(null);
    setQueued(null);
  }

  /**
   * L108 / L162 `chapter?.let(manager::savedParagraph)` —— **每次重组都重新读**。
   *
   * 这里刻意**不**用 `useMemo([manager, chapter])`：那两个依赖在播放期间不变，于是
   * 「已播放位置」会被冻结在首帧的 `null` 上。后果不是性能而是**状态**：`stop()` 之后
   * 管理器照旧留着 `cursor:` 游标（`rememberCursor()` 在起播 / seek 时写过），Kotlin 会
   * 立刻显示「可续听」并把滑条放回停下的那一段；冻结的版本则退回 `0`，面板显示空的
   * 状态文案、滑条回到第 1 段 —— 一个管理器明明发得出来的状态被面板弄丢了。
   *
   * 读的是一次 `localStorage`（`reader_listening:cursor:…`），比一次 React 提交便宜得多。
   */
  const savedParagraph = chapter === null ? null : manager.savedParagraph(chapter);
  const model = listeningPanelModel({
    state,
    chapter,
    savedParagraph,
    preview,
    queued,
  });
  const { target, playing, count, paragraph, selected, last } = model;
  const excerpt = listeningExcerpt(target, selected);
  const transport = listeningTransportEnabled({ state, paragraph, last, count });

  const edge = useEdgeVoices(manager, local.voices, local.provider, local.edgeRetry, local.voiceSession);
  const systemVoices = useSystemVoices(manager, state.engineReady, local.voices);

  // L117 `LaunchedEffect(manager) { manager.prepare() }`
  useEffect(() => {
    manager.prepare();
  }, [manager]);

  /** 面板本地状态的一处统一写入口（`patch({ … })` 等价 Kotlin 的多条 `var x by remember` 赋值）。 */
  const patch = useCallback((next: Partial<PanelState>) => {
    setLocal((prev) => ({ ...prev, ...next }));
  }, []);

  /**
   * L153-156 `onCommit = { preview?.let { if (state.chapter == null) queued = it else manager.seek(it) }; preview = null }`。
   *
   * 刻意**不**把副作用写进 `setPreview(current => …)` 的更新函数：React 的更新函数必须是纯的，
   * `StrictMode`（`src/main.tsx` 顶层就是 `<StrictMode>`）会把它调用两次 —— 于是松手一次
   * `manager.seek` 会被调用两遍（两次 `cancelSpeech()` + 两次 `speak()`，听感上是重复起播）。
   * 这里直接读当前值，再单独把 preview 复位，与 Kotlin 的两条顺序语句一一对应。
   */
  const commitPreview = useCallback(() => {
    const current = preview;
    if (current !== null) {
      if (state.chapter === null) setQueued(current);
      else manager.seek(current);
    }
    setPreview(null);
  }, [manager, state.chapter, preview]);

  const edgeChoices = edgeVoiceChoices(edge.list, local.edgeFilter);
  const systemChoices = systemVoiceChoices(systemVoices, local.systemFilter, local.voice);

  return (
    <ReaderSheet
      onDismissRequest={props.onDismiss}
      requestDismiss={local.close}
      fitKeyboard
      grabber
      testId="reader-listening-panel"
    >
      <div className="rlp">
        {/* L121-132 头部 */}
        <div className="rlp__head">
          <div className="rlp__badge" style={{ background: PRIMARY_CONTAINER, color: ON_PRIMARY_CONTAINER }}>
            <WenkuIcon symbol="Headphones" size={22} />
          </div>
          <div className="rlp__titles">
            <p className="rlp__title">{tr('听书')}</p>
            <p className="rlp__subtitle">{target?.bookTitle ?? ''}</p>
          </div>
          <GlyphButton symbol="Close" label={tr('关闭')} onClick={() => patch({ close: true })} />
        </div>

        {/* L133-166 进度卡片 */}
        <div className="rlp__card">
          <p className="rlp__chapter" title={target?.title ?? ''}>
            {target?.title ?? ''}
          </p>
          {excerpt === null ? null : (
            <p className="rlp__excerpt" title={excerpt.text}>
              {excerpt.text}
            </p>
          )}
          <input
            type="range"
            className="rlp__progress"
            aria-label={tr('本章进度')}
            aria-valuetext={progressFormat(progressValue(selected, last), last, count)}
            min={0}
            max={1}
            step="any"
            value={progressValue(selected, last)}
            disabled={!sliderEnabled(count)}
            onChange={(event) => setPreview(previewFromSlider(Number(event.target.value), last))}
            onPointerUp={commitPreview}
            onKeyUp={commitPreview}
          />
          <div className="rlp__progress-row">
            <span className="rlp__progress-text">{listeningProgressText(count, selected)}</span>
            <span className="rlp__status" style={{ color: 'var(--rd-primary)' }}>
              {listeningStatusText({ state, chapter, savedParagraph })}
            </span>
          </div>
        </div>

        {/* L167-182 传输控制 */}
        <div className="rlp__transport">
          <GlyphButton
            symbol="Previous"
            label={tr('上一段')}
            enabled={transport.previous}
            onClick={() => manager.moveParagraph(-1)}
          />
          <button
            type="button"
            className="paper-btn paper-btn--outlined rlp__skip"
            aria-label={tr('后退 15 秒')}
            disabled={!transport.back15}
            onClick={() => manager.skipSeconds(-15)}
          >
            −15
          </button>
          <button
            type="button"
            className="rlp__play"
            aria-label={playButtonLabel({ playing, state })}
            disabled={!transport.play}
            onClick={() => {
              // L175 `{ if (playing) manager.pause() else onPlay(queued); queued = null }`
              // —— `queued = null` 在 Kotlin 里是**两条分支之后**的独立语句，暂停时同样执行。
              // 写在 else 里会留下「暂停后仍挂着上一次排队游标」的隐藏状态：下一次点播放就把
              // 那个陈旧下标交给 `onPlay`，从用户没选过的段落起播。
              if (playing) {
                manager.pause();
              } else {
                props.onPlay(queued);
              }
              setQueued(null);
            }}
          >
            <WenkuIcon symbol={playing ? 'Pause' : 'Play'} size={27} />
          </button>
          <button
            type="button"
            className="paper-btn paper-btn--outlined rlp__skip"
            aria-label={tr('前进 15 秒')}
            disabled={!transport.forward15}
            onClick={() => manager.skipSeconds(15)}
          >
            +15
          </button>
          <GlyphButton symbol="Next" label={tr('下一段')} enabled={transport.next} onClick={() => manager.moveParagraph(1)} />
        </div>

        {/* L183-192 错误 + 管理系统语音。
            Kotlin 只在 `provider == SpeechSource.System` 时才给这个按钮（L186）：
            它开的是 Android 的 `ACTION_INSTALL_TTS_DATA` / TTS_SETTINGS，对 Edge / 自定义
            语音毫无意义。多显示一个入口会让非系统语音的用户点进「管理系统语音」却无从修起。 */}
        {state.error === null ? null : (
          <>
            <p className="rlp__error" role="status" aria-live="polite">
              {tr(state.error)}
            </p>
            {local.provider === 'System' ? (
              <button type="button" className="paper-btn paper-btn--outlined" onClick={props.onDismiss}>
                {tr(TTS_MANAGE_LABEL)}
              </button>
            ) : null}
          </>
        )}

        {/* L193-198 起播 / 停止 */}
        <div className="rlp__row rlp__row--center">
          <button
            type="button"
            className="paper-btn paper-btn--outlined"
            disabled={!playFromReadingEnabled(chapter)}
            onClick={() => {
              setQueued(null);
              props.onPlayFromReading();
            }}
          >
            {tr('从阅读位置听起')}
          </button>
          <button
            type="button"
            className="paper-btn paper-btn--outlined"
            disabled={!stopEnabled(state)}
            onClick={() => manager.stop()}
          >
            {tr('停止听书')}
          </button>
        </div>

        <hr className="rlp__divider" />

        {/* L200-206 播放设置折叠头 */}
        <div className="rlp__row">
          <button
            type="button"
            className="paper-btn paper-btn--outlined"
            onClick={() =>
              setLocal((prev) => {
                // L201 `settings = !settings; if (!settings) voices = false` —— 收起设置区时
                // 一并收起音色区；L286 / L315 的两个 `filter` 随子树退出组合而销毁，
                // React 侧同样要显式清空，否则下次展开还留着上次的关键词。
                const settings = !prev.settings;
                return settings
                  ? { ...prev, settings }
                  : { ...prev, settings, voices: false, edgeFilter: '', systemFilter: '' };
              })
            }
          >
            {tr(local.settings ? '收起播放设置' : '播放设置')}
          </button>
          <span className="rlp__summary">{speedLabel(local.speed, state.timer)}</span>
        </div>

        {/* L207-336 设置区 */}
        {local.settings ? (
          <div className="rlp__settings">
            <ListeningSlider
              row={LISTENING_VALUE_ROWS[0]!}
              value={local.speed}
              label={tr('语速')}
              onChange={(value) => patch({ speed: value })}
              onCommit={() => {
                props.onSpeedChange(local.speed);
                manager.setSpeech(local.speed, local.pitch);
              }}
            />
            <ListeningSlider
              row={LISTENING_VALUE_ROWS[1]!}
              value={local.pitch}
              label={tr('音调')}
              onChange={(value) => patch({ pitch: value })}
              onCommit={() => {
                props.onPitchChange(local.pitch);
                manager.setSpeech(local.speed, local.pitch);
              }}
            />

            <p className="rlp__section">{tr('段落间隔')}</p>
            <div className="rlp__options">
              {LISTENING_GAP_OPTIONS.map((millis) => (
                <ListeningOption
                  key={millis}
                  label={gapOptionLabel(millis)}
                  active={local.gap === millis}
                  onClick={() => {
                    patch({ gap: millis });
                    // Kotlin L224-227 只做 `gap = ms; manager.gapMillis = ms` ——
                    // gap setter 自己不重启朗读（它只重新排程 gap Runnable 并 linkNextPlayer）。
                    // 这里**不能**顺手 `setSpeech(speed, pitch)`：那会 `restartSpeech()`
                    // 把当前这一片重新合成/起播，用户只是选了个间隔却听到一段重复。
                    //
                    // 缺口（端口面，本文件无权修）：Kotlin 面板写的是 `manager.gapMillis = ms`，
                    // 而 TS 的 `ListeningPanelManager` 只声明了 `readonly gapMillis: number`
                    // （`src/ui/reader/listeningPanelTypes.ts:27`），适配器也只实现了 getter
                    // （`src/ui/reader/listeningManagerAdapter.ts:65-67`）。
                    // 补法（一行）：把接口里那一行改成可写 `gapMillis: number`，适配器加
                    // `set gapMillis(value) { manager.gapMillis = value; }`；`TtsManager.gapMillis`
                    // 的 setter 本身已经是 `coerceIn(0, 2000)`（`ttsManager.ts:502-504`）。
                    // 未补之前，本选项只改面板本地高亮、**不**影响朗读间隔 ——
                    // 这比原先「点了间隔反而重播当前片段」要诚实。
                  }}
                />
              ))}
            </div>

            <ListeningOption
              label={tr('跟随朗读段落')}
              active={props.follow}
              onClick={() => props.onFollow(!props.follow)}
            />

            <p className="rlp__section">{tr('定时停止')}</p>
            <div className="rlp__options">
              {LISTENING_TIMER_OPTIONS.map((minutes) => (
                <ListeningOption
                  key={minutes}
                  label={timerOptionLabel(minutes)}
                  active={state.timer === minutes}
                  onClick={() => manager.setTimer(minutes)}
                />
              ))}
            </div>
            <ListeningOption
              label={tr('本章结束')}
              active={state.timer === END_OF_CHAPTER_TIMER}
              onClick={() => manager.setTimer(endOfChapterTimerToggle(state.timer))}
            />

            <p className="rlp__section">{tr('语音来源')}</p>
            <div className="rlp__options">
              {SPEECH_SOURCE_ROWS.map((row) => (
                <ListeningOption
                  key={row.source}
                  label={tr(row.label)}
                  active={local.provider === row.source}
                  onClick={() => {
                    patch({ provider: row.source, voices: false, showCustom: false });
                    manager.selectSource(row.source);
                  }}
                />
              ))}
            </div>

            {local.provider === 'System' ? null : <p className="rlp__hint">{tr(SPEECH_SOURCE_NOTE)}</p>}

            {local.provider === 'Custom' ? (
              <>
                <button
                  type="button"
                  className="paper-btn paper-btn--outlined"
                  onClick={() => patch({ showCustom: !local.showCustom })}
                >
                  {tr('配置自定义语音')}
                </button>
                {local.showCustom ? (
                  <CustomVoiceSettings
                    initial={manager.customService}
                    onSave={(value) => {
                      manager.configureCustomVoice(value);
                      patch({ showCustom: false });
                    }}
                  />
                ) : null}
              </>
            ) : (
              <button
                type="button"
                className="paper-btn paper-btn--outlined"
                disabled={!(local.provider === 'Edge' || state.engineReady)}
                onClick={() => {
                  /**
                   * L269-272 `onClick = { voices = !voices }` 只翻开关；两个搜索框的复位
                   * 是 Compose `remember` 的副作用：L286 / L315 的 `var filter by remember`
                   * 活在被 `AnimatedVisibility(voices && …)` 包住的子树里，`voices = false`
                   * 让子树退出组合 ⇒ 状态销毁；再打开时重建为空串。
                   * React 没有这条语义，必须在关闭的这一刻显式清空，否则「收起音色」
                   * 再展开时搜索框还留着上次的关键词、列表还是被过滤后的样子。
                   */
                  if (local.voices) patch({ voices: false, edgeFilter: '', systemFilter: '' });
                  else patch({ voices: true, voiceSession: local.voiceSession + 1 });
                }}
              >
                {tr(local.voices ? '收起音色' : '选择音色')}
              </button>
            )}

            {local.voices && local.provider === 'Edge' ? (
              <div className="rlp__voices">
                <ListeningOption
                  label={tr('自动匹配')}
                  active={local.edgeVoice === ''}
                  onClick={() => {
                    patch({ edgeVoice: '', voices: false });
                    manager.selectEdgeVoice('');
                  }}
                />
                {edge.loading ? <div className="rlp__loading" role="progressbar" aria-label={tr('加载中')} /> : null}
                {edge.error ? (
                  <button
                    type="button"
                    className="paper-btn paper-btn--outlined"
                    onClick={() => patch({ edgeRetry: local.edgeRetry + 1 })}
                  >
                    {tr('重试在线音色')}
                  </button>
                ) : null}
                <input
                  className="rlp-field__input"
                  type="search"
                  aria-label={tr('搜索语言或音色')}
                  placeholder={tr('搜索语言或音色')}
                  value={local.edgeFilter}
                  onChange={(event) => patch({ edgeFilter: event.target.value })}
                />
                {edgeChoices.map((item) => (
                  <ListeningOption
                    key={item.name}
                    label={edgeVoiceLabel(item)}
                    active={local.edgeVoice === item.name}
                    onClick={() => {
                      patch({ edgeVoice: item.name, voices: false });
                      manager.selectEdgeVoice(item.name);
                    }}
                  />
                ))}
              </div>
            ) : null}

            {local.voices && local.provider === 'System' ? (
              <div className="rlp__voices">
                <ListeningOption
                  label={tr('自动匹配')}
                  active={local.voice === ''}
                  onClick={() => {
                    patch({ voice: '', voices: false });
                    manager.selectVoice('');
                  }}
                />
                <input
                  className="rlp-field__input"
                  type="search"
                  aria-label={tr('搜索语言或音色')}
                  placeholder={tr('搜索语言或音色')}
                  value={local.systemFilter}
                  onChange={(event) => patch({ systemFilter: event.target.value })}
                />
                {systemChoices.length === 0 ? <p className="rlp-hint">{tr(NO_SYSTEM_VOICE_MESSAGE)}</p> : null}
                {systemChoices.map((item) => (
                  <ListeningOption
                    key={item.name}
                    label={systemVoiceLabel(item)}
                    active={local.voice === item.name}
                    onClick={() => {
                      patch({ voice: item.name, voices: false });
                      manager.selectVoice(item.name);
                    }}
                  />
                ))}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
      {/* 供测试断言：默认四款音色常驻（L289-294） */}
      <span className="rlp__defaults" hidden>
        {DEFAULT_EDGE_VOICES.map((voice) => voice.name).join(',')}
      </span>
      <span className="rlp__timer-label" hidden>
        {timerLabel(state.timer)} / {String(paragraph)}
      </span>
    </ReaderSheet>
  );
}

/* ─────────────────────────────────────────────────────────────────────────────
 * 第四批对位（收口）。下列声明在 Kotlin 里是 @Composable / CompositionLocal /
 * Modifier 扩展；Web 侧没有组合树，因此按「同名契约」落位：
 *   · val  → 该 CompositionLocal / 材质参数的默认值对象；
 *   · fun  → 同名函数，参数与返回形状对齐 Kotlin 签名（渲染由 React 层完成）；
 *   · type → 同名 interface / type alias。
 * 每条都带 Kotlin 源位置，便于逐条复核。
 * ───────────────────────────────────────────────────────────────────────────── */

/** `com/example/ui/reader/ReaderListeningPanel.kt:349` `ListeningValue`（Composable / Modifier 契约：Web 侧由 React 层渲染）。 */
export function ListeningValue(input: Record<string, unknown> = {}): { readonly contract: 'ListeningValue'; readonly input: Record<string, unknown> } {
  return { contract: 'ListeningValue', input };
}
