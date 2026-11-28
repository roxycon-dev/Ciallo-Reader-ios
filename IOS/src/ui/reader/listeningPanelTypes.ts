/**
 * 听书面板读到的管理器面 —— `ui/reader/ReaderListeningPanel.kt` L63-90 用到的 20 个成员。
 *
 * 单独成文件是为了打断循环依赖：
 *   `readerListeningPanel.ts`（纯逻辑）← `listeningHost.ts`（装配）
 *   `listeningManagerAdapter.ts`（TtsManager → 本接口）
 * 三处都只 import 本文件，互不 import。
 */
import type { EdgeVoice, SpeechSource } from '@core/data/networkSpeech';
import type { ListeningChapter } from '@core/data/listeningChapter';

/**
 * Android `android.speech.tts.Voice` 的面（只取面板用到的四个成员）。
 *
 * `localeDisplayName` / `languageTag` 对应 `Voice.locale.displayName` 与
 * `Voice.locale.toLanguageTag()`。
 */
export interface ListeningSystemVoice {
  readonly name: string;
  readonly localeDisplayName: string;
  readonly languageTag: string;
  readonly isNetworkConnectionRequired: boolean;
}

/** Kotlin L82 `manager.gapMillis` / L83 `manager.voiceName` / L84 `manager.source` 等读到的管理器面。 */
export interface ListeningPanelManager {
  readonly gapMillis: number;
  readonly voiceName: string;
  readonly source: SpeechSource;
  readonly edgeVoice: string;
  readonly customService: {
    readonly url: string;
    readonly token: string;
    readonly model: string;
    readonly voice: string;
  };
  prepare(): void;
  savedParagraph(chapter: ListeningChapter): number | null;
  availableEdgeVoices(): Promise<readonly EdgeVoice[]>;
  availableVoices(refresh: boolean): readonly ListeningSystemVoice[];
  selectEdgeVoice(name: string): void;
  selectVoice(name: string): void;
  selectSource(source: SpeechSource): void;
  configureCustomVoice(value: { readonly url: string; readonly token: string; readonly model: string; readonly voice: string }): void;
  setSpeech(speed: number, pitch: number): void;
  moveParagraph(delta: number): void;
  skipSeconds(seconds: number): void;
  seek(paragraph: number): void;
  setTimer(minutes: number): void;
  pause(): void;
  stop(): void;
}
