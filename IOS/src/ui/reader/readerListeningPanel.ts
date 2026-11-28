/**
 * `ui/reader/ReaderListeningPanel.kt`（394 行）→ 本文件（纯逻辑）+ `src/ui/components/reader/ReaderListeningPanel.tsx`（React 壳）。
 *
 * 听书面板：段落进度条、±15 秒、播放/暂停、语速/音调、段落间隔、定时停止、
 * 语音来源（系统 / Edge / 自定义）与音色选择。
 *
 * Kotlin → TS 映射
 * ────────────────
 *   L62-73     `ReaderListeningPanel(manager, state, chapter, prefs, ...)` 的形参表 → `ListeningPanelProps`
 *   L74-115    面板本地状态（close/settings/voices/speed/pitch/gap/voice/provider/…） → React 壳的 useState
 *   L105-112   `target` / `playing` / `count` / `paragraph` / `selected` / `last` 的推导 → `listeningPanelModel`
 *   L138-143   摘录（`target?.paragraphs?.getOrNull(selected)?.text`） → `listeningExcerpt`
 *   L145-157   `WenkuReaderProgressSlider` 的 value / format → `progressValue` / `progressFormat`
 *   L159-163   进度文案 + 状态文案 → `listeningProgressText` / `listeningStatusText`
 *   L204-205   `${"%.2f".format(speed)}× · ${timerLabel(timer)}` → `speedLabel` / `timerLabel`
 *   L221-239   段落间隔 / 定时停止 / 本章结束 三组选项 → `gapOptionLabel` / `timerOptionLabel` / `END_OF_CHAPTER_TIMER`
 *   L240-255   语音来源三行 → `SPEECH_SOURCE_ROWS` / `speechSourceNoteVisible`
 *   L279-303   Edge 音色：默认四款 + 在线列表，`distinctBy name`、包含过滤、`take(30)` → `edgeVoiceChoices`
 *   L310-333   系统音色：包含过滤、`sortedBy { it.name != voice }`、`take(24)` → `systemVoiceChoices`
 *   L341-346   `timerLabel(timer)` → `timerLabel`
 *   L348-357   `ListeningValue(label, value, range, steps, …)` → `LISTENING_VALUE_ROWS` + `listeningValueLabel`
 *   L359-372   `ListeningOption(label, active, onClick)` → `listeningOptionStyle`
 *   L374-394   `CustomVoiceSettings(initial, onSave)` → `customVoiceDraft` / `CUSTOM_VOICE_LIMITS`
 *
 * 三处只有读原文才会注意到的细节
 * ──────────────────────────────
 * 1. **进度滑块的除零保护在 `last` 上**：`selected / last.coerceAtLeast(1)`，而 `last =
 *    (count - 1).coerceAtLeast(0)`。只有一段时 slider 落在 0，且 `enabled = count > 1`
 *    让它不可拖 —— 少写 `coerceAtLeast(1)` 会在单段章节里除以 0 得到 `NaN`，
 *    Slider 会直接崩（Compose 对 `NaN` 值抛 `IllegalArgumentException`）。
 * 2. **`timer` 的三态是 `-1 / 0 / 正数`**（`-1` = 本章结束、`0` = 关闭、正数 = 分钟），
 *    而不是布尔。「本章结束」的选项复用同一个 `ListeningOption`，且点它时是
 *    `if (state.timer == -1) 0 else -1`（**再点一次取消**）。
 * 3. **Edge 音色列表是「默认四款 + 在线返回」再 `distinctBy { it.name }`**：
 *    默认四款排在前面，所以在线列表里同名的会被丢掉（保留默认那款的 `label`）。
 *    `take(30)` 是在过滤之后 —— 搜索框输入时不会「先截断再过滤」导致结果为空。
 */
import { tr } from '@core/i18n';
import type { EdgeVoice, SpeechSource } from '@core/data/networkSpeech';
import { customVoiceServiceValid, type CustomVoiceService } from '@core/data/networkSpeech';
import type { ListeningChapter, ListeningState, SpokenParagraph } from '@core/data/listeningChapter';

/** Kotlin L82 `manager.gapMillis` / L83 `manager.voiceName` / L84 `manager.source` 等读到的管理器面。 */
import type { ListeningPanelManager, ListeningSystemVoice } from './listeningPanelTypes';
export type { ListeningPanelManager, ListeningSystemVoice };

/** L63-73 形参表的可读投影。 */
export interface ListeningPanelProps {
  readonly manager: ListeningPanelManager;
  readonly state: ListeningState;
  readonly chapter: ListeningChapter | null;
  readonly speed: number;
  readonly pitch: number;
  readonly follow: boolean;
  readonly onFollow: (follow: boolean) => void;
  readonly onPlay: (from: number | null) => void;
  readonly onPlayFromReading: () => void;
  readonly onDismiss: () => void;
}

/** L105-112 的推导结果。 */
export interface ListeningPanelModel {
  readonly target: ListeningChapter | null;
  /** `state.playing || state.preparing` —— 图标与文案都用它。 */
  readonly playing: boolean;
  readonly count: number;
  readonly paragraph: number;
  /** `preview ?? queued ?? paragraph`。 */
  readonly selected: number;
  /** `(count - 1).coerceAtLeast(0)`。 */
  readonly last: number;
}

/**
 * L105-112。
 *
 * `paragraph` 的分支是「有活动章节用 state.paragraph，否则用本地的续听游标
 * `manager.savedParagraph(chapter)`」。UI 在拖动预览（`preview`）/ 排队（`queued`）
 * 时改的是 `selected`，不是 `paragraph` —— 这样松手前不会真的换段。
 */
export function listeningPanelModel(input: {
  readonly state: ListeningState;
  readonly chapter: ListeningChapter | null;
  readonly savedParagraph: number | null;
  readonly preview: number | null;
  readonly queued: number | null;
}): ListeningPanelModel {
  const target = input.state.chapter ?? input.chapter;
  const playing = input.state.playing || input.state.preparing;
  const count = target?.paragraphs.length ?? 0;
  const paragraph = input.state.chapter !== null ? input.state.paragraph : (input.savedParagraph ?? 0);
  const selected = input.preview ?? input.queued ?? paragraph;
  const last = Math.max(count - 1, 0);
  return { target, playing, count, paragraph, selected, last };
}

/** L112 `val last = (count - 1).coerceAtLeast(0)`。 */
export function paragraphLastIndex(count: number): number {
  return Math.max(count - 1, 0);
}

/** L146 `value = selected.toFloat() / last.coerceAtLeast(1)`。 */
export function progressValue(selected: number, last: number): number {
  return selected / Math.max(last, 1);
}

/** L148 `format = { "${(it * last).roundToInt() + 1} / $count" }`（`roundToInt` = 四舍五入远离零）。 */
export function progressFormat(value: number, last: number, count: number): string {
  return `${String(Math.sign(value * last) * Math.round(Math.abs(value * last)) + 1)} / ${String(count)}`;
}

/** L152 `onValueChange = { preview = (it * last).roundToInt() }`。 */
export function previewFromSlider(value: number, last: number): number {
  return Math.sign(value * last) * Math.round(Math.abs(value * last));
}

/** L150 `enabled = count > 1`。 */
export function sliderEnabled(count: number): boolean {
  return count > 1;
}

/** L138 `target?.paragraphs?.getOrNull(selected)?.text`。 */
export function listeningExcerpt(target: ListeningChapter | null, selected: number): SpokenParagraph | null {
  if (target === null) return null;
  return target.paragraphs[selected] ?? null;
}

/** L159 `if (count > 0) "${selected + 1} / $count ${tr("段")}" else tr("本章没有可朗读的正文")`。 */
export function listeningProgressText(count: number, selected: number): string {
  if (count > 0) return `${String(selected + 1)} / ${String(count)} ${tr('段')}`;
  return tr('本章没有可朗读的正文');
}

/**
 * L161-163 的状态文案。
 *
 * 顺序即优先级（1.6.8 在最前面插了 `buffering`）：
 * `buffering != null` → `preparing` → `playing` → `finished && chapter != null` →
 * `chapter != null || savedParagraph != null`。
 *
 * `buffering` 由 `TtsManager` 写入具体文案（`"正在准备语音"` / `"正在加载下一章"`），
 * Kotlin 原文是 `tr(state.buffering)` —— 先 `tr()` 再比，所以这里也走 `tr()`。
 */
export function listeningStatusText(input: {
  readonly state: ListeningState;
  readonly chapter: ListeningChapter | null;
  readonly savedParagraph: number | null;
}): string {
  if (input.state.buffering !== null) return tr(input.state.buffering);
  if (input.state.preparing) return tr('正在准备语音');
  if (input.state.playing) return tr('朗读中');
  if (input.state.finished && input.state.chapter !== null) return tr('本章已播完');
  if (input.state.chapter !== null || input.savedParagraph !== null) return tr('可续听');
  return '';
}

/** L173-174 `tr(if (playing) "暂停" else if (state.chapter != null && !state.finished) "继续听书" else "播放")`。 */
export function playButtonLabel(input: {
  readonly playing: boolean;
  readonly state: ListeningState;
}): string {
  if (input.playing) return tr('暂停');
  if (input.state.chapter !== null && !input.state.finished) return tr('继续听书');
  return tr('播放');
}

/** L169-181 五个按钮的可用性。 */
export interface ListeningTransportEnabled {
  readonly previous: boolean;
  readonly back15: boolean;
  readonly play: boolean;
  readonly forward15: boolean;
  readonly next: boolean;
}

export function listeningTransportEnabled(input: {
  readonly state: ListeningState;
  readonly paragraph: number;
  readonly last: number;
  readonly count: number;
}): ListeningTransportEnabled {
  const hasChapter = input.state.chapter !== null;
  return {
    previous: hasChapter && input.paragraph > 0,
    back15: hasChapter && !input.state.finished,
    play: input.count > 0,
    forward15: hasChapter && !input.state.finished,
    next: hasChapter && input.paragraph < input.last,
  };
}

/** L194 `enabled = chapter?.paragraphs?.isNotEmpty() == true`。 */
export function playFromReadingEnabled(chapter: ListeningChapter | null): boolean {
  return chapter !== null && chapter.paragraphs.length > 0;
}

/** L197 `enabled = state.chapter != null`。 */
export function stopEnabled(state: ListeningState): boolean {
  return state.chapter !== null;
}

/**
 * L341-346 `timerLabel(timer)`。
 *
 * `timer < 0` → 本章结束；`timer > 0` → `"$timer min"`；否则 定时关闭。
 */
export function timerLabel(timer: number): string {
  if (timer < 0) return tr('本章结束');
  if (timer > 0) return `${String(timer)} min`;
  return tr('定时关闭');
}

/** L204-205 `"${"%.2f".format(Locale.ROOT, speed)}× · ${timerLabel(timer)}"`。 */
export function speedLabel(speed: number, timer: number): string {
  return `${speed.toFixed(2)}× · ${timerLabel(timer)}`;
}

/** L223 `listOf(0, 500, 1000, 2000)`。 */
export const LISTENING_GAP_OPTIONS: readonly number[] = [0, 500, 1000, 2000];
/** L233 `listOf(0, 15, 30, 60)`。 */
export const LISTENING_TIMER_OPTIONS: readonly number[] = [0, 15, 30, 60];
/** L239 `state.timer == -1`。 */
export const END_OF_CHAPTER_TIMER = -1;

/** L224 `if (ms == 0) tr("无") else "${ms / 1000f}s"` —— Kotlin `Float` 除法。 */
export function gapOptionLabel(millis: number): string {
  if (millis === 0) return tr('无');
  // Kotlin `ms / 1000f` 是 Float：`500 / 1000f == 0.5f`、`1000 / 1000f == 1f`、`2000 / 1000f == 2f`。
  return `${trimFloat(millis / 1000)}s`;
}

/** L234 `if (minutes == 0) tr("关闭") else "$minutes min"`。 */
export function timerOptionLabel(minutes: number): string {
  if (minutes === 0) return tr('关闭');
  return `${String(minutes)} min`;
}

/** L239 `if (state.timer == -1) 0 else -1`。 */
export function endOfChapterTimerToggle(timer: number): number {
  return timer === END_OF_CHAPTER_TIMER ? 0 : END_OF_CHAPTER_TIMER;
}

/** Kotlin `Float.toString()` 的常见形态：`0.5` / `1.0` / `2.0`。 */
function trimFloat(value: number): string {
  if (Number.isInteger(value)) return value.toFixed(1);
  return String(value);
}

/** L242-243 三行语音来源（`label` 走 `tr`）。 */
export interface SpeechSourceRow {
  readonly source: SpeechSource;
  readonly label: string;
}

export const SPEECH_SOURCE_ROWS: readonly SpeechSourceRow[] = [
  { source: 'System', label: '系统语音' },
  { source: 'Edge', label: 'Edge 语音' },
  { source: 'Custom', label: '自定义语音' },
];

/** L252 `if (provider != SpeechSource.System)` 的隐私提示可见性。 */
export function speechSourceNoteVisible(provider: SpeechSource): boolean {
  return provider !== 'System';
}

/** L253 `tr("联网朗读会将当前语段发送给所选语音服务。")`。 */
export const SPEECH_SOURCE_NOTE = '联网朗读会将当前语段发送给所选语音服务。';

/** L289-294 `defaultVoices`：四款内置神经语音（排在在线列表之前）。 */
export const DEFAULT_EDGE_VOICES: readonly EdgeVoice[] = [
  { name: 'zh-CN-XiaoxiaoNeural', locale: 'zh-CN', label: '晓晓' },
  { name: 'zh-CN-YunxiNeural', locale: 'zh-CN', label: '云希' },
  { name: 'ja-JP-NanamiNeural', locale: 'ja-JP', label: 'Nanami' },
  { name: 'en-US-EmmaMultilingualNeural', locale: 'en-US', label: 'Emma' },
];

/** L295 `take(30)`。 */
export const EDGE_VOICE_LIMIT = 30;
/** L322 `take(24)`。 */
export const SYSTEM_VOICE_LIMIT = 24;

/**
 * L295-297 `(defaultVoices + edgeVoices).distinctBy { it.name }.filter { … }.take(30)`。
 *
 * `contains(filter, ignoreCase = true)`：`name` / `label` / `locale` 三者任一命中。
 * 空过滤串时 `"".contains` 恒真（Kotlin 与 JS 一致），所以空搜索返回前 30 条。
 */
export function edgeVoiceChoices(
  online: readonly EdgeVoice[],
  filter: string,
  limit: number = EDGE_VOICE_LIMIT,
): EdgeVoice[] {
  const seen = new Set<string>();
  const distinct: EdgeVoice[] = [];
  for (const voice of [...DEFAULT_EDGE_VOICES, ...online]) {
    if (seen.has(voice.name)) continue;
    seen.add(voice.name);
    distinct.push(voice);
  }
  const needle = filter.toLowerCase();
  return distinct
    .filter(
      (voice) =>
        voice.name.toLowerCase().includes(needle) ||
        voice.label.toLowerCase().includes(needle) ||
        voice.locale.toLowerCase().includes(needle),
    )
    .slice(0, limit);
}

/** L298 `ListeningOption(item.label + " · " + item.locale, edgeVoice == item.name)`。 */
export function edgeVoiceLabel(voice: EdgeVoice): string {
  return `${voice.label} · ${voice.locale}`;
}

/**
 * L318-323 系统音色的过滤与排序。
 *
 * `sortedBy { it.name != voice }` 是**稳定排序布尔**：与当前选中同名者排最前，
 * 其余保持原顺序（Kotlin `sortedWith` 对等值稳定）。
 */
export function systemVoiceChoices(
  voices: readonly ListeningSystemVoice[],
  filter: string,
  selected: string,
  limit: number = SYSTEM_VOICE_LIMIT,
): ListeningSystemVoice[] {
  const needle = filter.toLowerCase();
  const matches = voices.filter(
    (voice) =>
      voice.name.toLowerCase().includes(needle) ||
      voice.localeDisplayName.toLowerCase().includes(needle) ||
      voice.languageTag.toLowerCase().includes(needle),
  );
  const preferred = matches.filter((voice) => voice.name === selected);
  const rest = matches.filter((voice) => voice.name !== selected);
  return [...preferred, ...rest].slice(0, limit);
}

/** L328 `"${item.locale.displayName} · ${item.name}"`。 */
export function systemVoiceLabel(voice: ListeningSystemVoice): string {
  return `${voice.localeDisplayName} · ${voice.name}`;
}

/** L325 `tr("没有匹配的系统音色")`。 */
export const NO_SYSTEM_VOICE_MESSAGE = '没有匹配的系统音色';

/**
 * L348-357 `ListeningValue` 的两行参数。
 *
 * `steps` 是**分段数**（Compose `Slider(steps=)` 语义：步点 = steps + 1），
 * 所以 `.5f..3f` 配 24 步时每一格 0.1（`(3 - 0.5) / 25`）；写 25 会整体错一格。
 */
export interface ListeningValueRow {
  readonly label: string;
  readonly rangeStart: number;
  readonly rangeEnd: number;
  readonly steps: number;
}

export const LISTENING_VALUE_ROWS: readonly ListeningValueRow[] = [
  { label: '语速', rangeStart: 0.5, rangeEnd: 3, steps: 24 },
  { label: '音调', rangeStart: 0.5, rangeEnd: 2, steps: 14 },
];

/** L354 `String.format(Locale.ROOT, "%.2f", value)`。 */
export function listeningValueLabel(value: number): string {
  return value.toFixed(2);
}

/** L356 `value.coerceIn(range)`。 */
export function clampToRange(value: number, row: ListeningValueRow): number {
  return Math.min(Math.max(value, row.rangeStart), row.rangeEnd);
}

/** L362 `if (active) primaryContainer else primaryContainer.copy(alpha = 0f)`。 */
export function listeningOptionBackground(active: boolean): string {
  return active ? 'var(--md-primary-container)' : 'transparent';
}

/** L366-370 的选中态排版：10dp 圆角 + h6/v4 内边距 + SemiBold。 */
export function listeningOptionStyle(active: boolean): {
  readonly borderRadiusPx: number;
  readonly paddingHorizontalPx: number;
  readonly paddingVerticalPx: number;
  readonly fontWeight: number;
  readonly color: string;
  readonly selected: boolean;
} {
  return {
    borderRadiusPx: 10,
    paddingHorizontalPx: 6,
    paddingVerticalPx: 4,
    fontWeight: active ? 600 : 400,
    color: active ? 'var(--md-on-primary-container)' : 'var(--md-on-surface-variant)',
    selected: active,
  };
}

/** L374-394 `CustomVoiceSettings` 四个输入框的 `take(n)` 上限。 */
export const CUSTOM_VOICE_LIMITS = { url: 2048, token: 1024, model: 120, voice: 120 } as const;

/** L380 `val value = CustomVoiceService(url.trim(), key.trim(), model.trim(), voice.trim())`。 */
export function customVoiceDraft(input: CustomVoiceService): CustomVoiceService {
  return {
    url: input.url.trim(),
    token: input.token.trim(),
    model: input.model.trim(),
    voice: input.voice.trim(),
  };
}

/** L392 `enabled = value.valid()`。 */
export function customVoiceSaveEnabled(input: CustomVoiceService): boolean {
  return customVoiceServiceValid(customVoiceDraft(input));
}

/** L383 `placeholder = { Text("https://example.org/v1/audio/speech") }`。 */
export const CUSTOM_VOICE_URL_PLACEHOLDER = 'https://example.org/v1/audio/speech';
/** L390 `tr("接口接受 JSON 格式的朗读请求，并返回音频。")`。 */
export const CUSTOM_VOICE_HINT = '接口接受 JSON 格式的朗读请求，并返回音频。';

/** L187-191 系统语音不可用时的申请入口（`TextToSpeech.Engine.ACTION_INSTALL_TTS_DATA`）。 */
export const TTS_INSTALL_ACTION = 'android.intent.action.INSTALL_TTS_DATA';
/** L189 `Intent("com.android.settings.TTS_SETTINGS")`。 */
export const TTS_SETTINGS_ACTION = 'com.android.settings.TTS_SETTINGS';
/** L191 `tr("管理系统语音")`。 */
export const TTS_MANAGE_LABEL = '管理系统语音';

/** L95-103 在线音色拉取的三种状态（`edgeLoading` / `edgeError` 的合并视图）。 */
export type EdgeVoiceLoadState = 'idle' | 'loading' | 'error' | 'ready';

export function edgeVoiceLoadState(input: {
  readonly voicesOpen: boolean;
  readonly provider: SpeechSource;
  readonly loading: boolean;
  readonly error: boolean;
  readonly count: number;
}): EdgeVoiceLoadState {
  if (!input.voicesOpen || input.provider !== 'Edge') return 'idle';
  if (input.loading) return 'loading';
  if (input.error) return 'error';
  return input.count > 0 ? 'ready' : 'idle';
}
