/**
 * 朗读合成音频的播放器 —— 测试用假播放器。
 *
 * 与 `platform/web/speechClipPlayer.ts` 的区别：**不碰 DOM**，时长 / 位置 / 播放状态
 * 全部可控，供 `ttsManager` 的 parity 测试断言：
 *   · `seekWithinChapter` 的「向后跳过 duration」与「向前倾倒」两条分支
 *   · `resumeTime` 在 `pause()` 时被记住
 *   · `onCompletion` 触发 `advance()` 后是续段还是换章
 */
import type { SpeechClipPlayer, SpeechClipPlayerPort } from '@platform/interfaces';

export interface MockSpeechClipPlayer extends SpeechClipPlayer {
  /** 手动设一个「已加载的时长」（毫秒）。`setDataSource` 之前调用即可覆盖默认值。 */
  setDuration(millis: number): void;
  /** 手动推进播放头（毫秒）。 */
  setPosition(millis: number): void;
  /** 手动触发「播完」。 */
  complete(): void;
  /** 手动触发「解码/播放失败」。 */
  crash(message?: string): void;
  readonly started: readonly true[];
  readonly seeks: readonly { readonly ms: number; readonly mode: 'closest' | 'exact' }[];
  readonly released: readonly true[];
  readonly sources: readonly string[];
}

export function createMockSpeechClipPlayerPort(defaultDurationMs = 30_000): SpeechClipPlayerPort & {
  readonly players: readonly MockSpeechClipPlayer[];
} {
  const players: MockSpeechClipPlayer[] = [];
  return {
    players,
    create(): SpeechClipPlayer {
      let duration = defaultDurationMs;
      let position = 0;
      let completion: (() => void) | null = null;
      let failure: ((error: Error) => void) | null = null;
      const started: true[] = [];
      const seeks: { ms: number; mode: 'closest' | 'exact' }[] = [];
      const released: true[] = [];
      const sources: string[] = [];
      const player: MockSpeechClipPlayer = {
        started,
        seeks,
        released,
        sources,
        setDuration(millis: number): void {
          duration = millis;
        },
        setPosition(millis: number): void {
          position = millis;
        },
        complete(): void {
          position = duration;
          completion?.();
        },
        crash(message = '无法播放语音音频'): void {
          failure?.(new Error(message));
        },
        async setDataSource(path: string): Promise<number> {
          sources.push(path);
          position = 0;
          return duration;
        },
        currentPosition(): number {
          return position;
        },
        duration(): number {
          return duration;
        },
        async start(): Promise<void> {
          started.push(true);
        },
        pause(): void {
          // 假播放器不推进时间轴
        },
        seekTo(ms: number, mode: 'closest' | 'exact'): void {
          seeks.push({ ms, mode });
          position = Math.max(ms, 0);
        },
        release(): void {
          released.push(true);
        },
        onCompletion(listener: () => void): void {
          completion = listener;
        },
        onError(listener: (error: Error) => void): void {
          failure = listener;
        },
      };
      players.push(player);
      return player;
    },
  };
}
