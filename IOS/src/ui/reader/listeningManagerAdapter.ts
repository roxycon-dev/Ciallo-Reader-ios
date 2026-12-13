/**
 * `TtsManager`（`data/TtsManager.kt`）→ `ListeningPanelManager`（`ReaderListeningPanel.kt` L63-90 读到的管理器面）。
 *
 * 为什么需要这层：Kotlin 侧面板直接拿 `TtsManager` 实例，用到的成员散在 20 多个
 * Kotlin 属性 / 方法上；本移植把这些成员**显式收敛成一个接口**
 * （`@ui/reader/readerListeningPanel` 的 `ListeningPanelManager`），因此需要一个
 * 薄适配器把 `TtsManager` + 平台端口拼起来 —— 这样面板本身不依赖任何宿主。
 *
 * 三处映射说明
 * ────────────
 * 1. `availableVoices(refresh)` 在 Kotlin 是**同步**返回 `List<Voice>`（`tts?.voices`），
 *    Web 的 `TtsEngine.getVoices()` 是 Promise。适配器因此保留一个**同步快照**：
 *    `prepare()` / `refreshVoices()` 时刷新，面板读快照。
 * 2. `Voice.locale.displayName` / `toLanguageTag()` 用 `Intl.DisplayNames` 与
 *    `TtsVoice.language` 计算（浏览器没有 `android.speech.tts.Voice`）。
 * 3. `customService` / `edgeVoice` / `voiceName` / `gapMillis` 是 Kotlin 的
 *    属性访问器；间隔可直接读写，其余设置经各自的选择方法保存。
 */
import type { TtsManager } from '@core/data/ttsManager';
import type { EdgeVoice, SpeechSource } from '@core/data/networkSpeech';
import type { ListeningChapter } from '@core/data/listeningChapter';
import type { ListeningPanelManager, ListeningSystemVoice } from '@ui/reader/readerListeningPanel';
import type { TtsVoice } from '@platform/interfaces';

/** `android.speech.tts.Voice.locale.displayName` 的等价物。 */
export function voiceLocaleDisplayName(languageTag: string): string {
  const tag = languageTag.replace(/_/g, '-');
  try {
    const names = new Intl.DisplayNames([tag, 'en'], { type: 'language' });
    const base = names.of(tag);
    if (base !== undefined) return base;
  } catch {
    // `Intl.DisplayNames` 在旧宿主上可能缺席 —— 回落到原始 tag，不静默成空串
  }
  return tag;
}

/** `TtsVoice` → `ListeningSystemVoice`（面板用的四个成员）。 */
export function toListeningSystemVoice(voice: TtsVoice): ListeningSystemVoice {
  return {
    name: voice.name,
    localeDisplayName: voiceLocaleDisplayName(voice.language),
    languageTag: voice.language,
    isNetworkConnectionRequired: false,
  };
}

export interface ListeningManagerAdapterDeps {
  readonly manager: TtsManager;
  /** L117 `LaunchedEffect(manager) { manager.prepare() }` 之后由引擎拉一次音色。 */
  readonly refreshVoices: () => Promise<void>;
}

/**
 * 把 `TtsManager` 适配成面板接口。
 *
 * 注意 `availableEdgeVoices()` / `availableVoices()` 的**同步/异步分界**：
 * 前者 Kotlin 本来就是 `suspend`（返回 Promise 合理），后者是同步属性访问（保留快照）。
 */
export function createListeningManager(
  deps: ListeningManagerAdapterDeps,
): ListeningPanelManager {
  const { manager } = deps;
  return {
    get gapMillis() {
      return manager.gapMillis;
    },
    set gapMillis(value: number) {
      manager.gapMillis = value;
    },
    get voiceName() {
      return manager.voiceName;
    },
    get source(): SpeechSource {
      return manager.source;
    },
    get edgeVoice() {
      return manager.edgeVoice;
    },
    get customService() {
      return manager.customService;
    },
    prepare(): void {
      manager.prepare();
      void deps.refreshVoices();
    },
    savedParagraph(chapter: ListeningChapter): number | null {
      return manager.savedParagraph(chapter);
    },
    availableEdgeVoices(): Promise<readonly EdgeVoice[]> {
      return manager.availableEdgeVoices();
    },
    availableVoices(refresh: boolean): readonly ListeningSystemVoice[] {
      return manager.availableVoices(refresh).map(toListeningSystemVoice);
    },
    selectEdgeVoice(name: string): void {
      manager.selectEdgeVoice(name);
    },
    selectVoice(name: string): void {
      manager.selectVoice(name);
    },
    selectSource(source: SpeechSource): void {
      manager.selectSource(source);
    },
    configureCustomVoice(value): void {
      manager.configureCustomVoice(value);
    },
    setSpeech(speed: number, pitch: number): void {
      manager.setSpeech(speed, pitch);
    },
    moveParagraph(delta: number): void {
      manager.moveParagraph(delta);
    },
    skipSeconds(seconds: number): void {
      manager.skipSeconds(seconds);
    },
    seek(paragraph: number): void {
      manager.seek(paragraph);
    },
    setTimer(minutes: number): void {
      manager.setTimer(minutes);
    },
    pause(): void {
      manager.pause();
    },
    stop(): void {
      manager.stop();
    },
  };
}
