/**
 * ttsAckAndPreloadGate.test.ts —— 两条「只许有一条路径」的硬约束。
 *
 * ## 一、`preparing` 只能由**前台服务 ack** 推进（Kotlin `TtsManager.kt:234-242`）
 *
 * Kotlin 里 `update { copy(playing = true, preparing = false) }` 只有一处，且它的入口
 * `startWhenReady()` 有三道闸：`foreground`（= `serviceStarted` 置真）、
 * `source == System` 时还要求 `engineReady`、以及 `preparing` 本身。
 * `initialized()` 也会调 `startWhenReady()`，但那时 `foreground` 仍是 false —— 所以
 * **引擎初始化完成不是第二条推进路径**。
 *
 * 本文件把这条「不是」变成断言：System 源下等引擎就绪、再拿错会话号去 ack，`preparing`
 * 都不许归零；只有归属 ack 能把它翻成 `playing`。另一处清 `preparing` 的是 `pause()`，
 * 与推进是两件事（两处写入，全仓就这两处）。
 *
 * ## 二、第二播放器只在端口**显式声明** `supportsPreloading === true` 时创建
 *
 * Kotlin 无条件 `current.setNextMediaPlayer(next)`（`TtsManager.kt:504-513`）—— 那是
 * `MediaPlayer` 自带的能力。本移植把它降级成端口的**可选能力**：缺省 = 不支持，缺陷时
 * 一个播放器都不多建（`platform/interfaces.ts` 的 `SpeechClipPlayerPort.supportsPreloading`
 * 契约）。注意门禁只落在**播放器**上：片段文件的预取（合成 + 入缓存）与 Kotlin 一样无条件，
 * 因为那是「自动推进时不必重新合成」，与「能不能提前 open 第二个播放器」不是一回事。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { androidReference } from '../helpers/androidReference';
import type { ListeningChapter } from '@core/data/listeningChapter';
import { SpeechSource, type EdgeVoice, type NetworkSpeech } from '@core/data/networkSpeech';
import { TtsManager, resetTtsSessionCounter, type TtsManagerDeps } from '@core/data/ttsManager';
import type { SpeechClipPlayer, SpeechClipPlayerPort, TtsEngine } from '@platform/interfaces';

function kotlin(relative: string): string {
  return readFileSync(androidReference(relative), 'utf8');
}

function source(relative: string): string {
  return readFileSync(path.resolve(import.meta.dirname, '..', '..', relative), 'utf8');
}

const KT_TTS = kotlin('app/src/main/java/com/example/data/TtsManager.kt');
const KT_SERVICE = kotlin('app/src/main/java/com/example/data/TtsPlaybackService.kt');
const TS_TTS = source('src/core/data/ttsManager.ts');

/* ══════════════════════ 夹具 ══════════════════════ */

function memoryPrefs(): TtsManagerDeps['prefs'] {
  const values = new Map<string, string | number | boolean>();
  return {
    getString: (key, fallback) => (typeof values.get(key) === 'string' ? (values.get(key) as string) : fallback),
    getInt: (key, fallback) => (typeof values.get(key) === 'number' ? (values.get(key) as number) : fallback),
    getBoolean: (key, fallback) => (typeof values.get(key) === 'boolean' ? (values.get(key) as boolean) : fallback),
    putString: (key, value) => void values.set(key, value),
    putInt: (key, value) => void values.set(key, value),
    putBoolean: (key, value) => void values.set(key, value),
    remove: (key) => void values.delete(key),
  };
}

function memoryFiles(): TtsManagerDeps['files'] {
  const paths = new Map<string, Uint8Array>();
  let counter = 0;
  return {
    async createTemp(suffix) {
      counter += 1;
      return `/tmp/gate-${String(counter)}${suffix}`;
    },
    async write(target, bytes) {
      paths.set(target, bytes);
    },
    async delete(target) {
      paths.delete(target);
    },
    async length(target) {
      return paths.get(target)?.length ?? 0;
    },
  };
}

function fakeEngine(): TtsEngine {
  return {
    async speak() {},
    async stop() {},
    async pause() {},
    async resume() {},
    async getVoices() {
      return [];
    },
  };
}

interface PlayerRecord {
  readonly paths: string[];
  started: number;
  released: number;
}

function recordingPlayers(declaresPreloading: boolean): {
  readonly port: SpeechClipPlayerPort;
  readonly records: PlayerRecord[];
} {
  const records: PlayerRecord[] = [];
  const port = {
    // 只有声明 true 时才带这个属性：缺省（不是 `false`）也必须被当成「不支持」。
    ...(declaresPreloading ? { supportsPreloading: true } : {}),
    create(): SpeechClipPlayer {
      const record: PlayerRecord = { paths: [], started: 0, released: 0 };
      records.push(record);
      return {
        async setDataSource(target: string) {
          record.paths.push(target);
          return 10_000;
        },
        currentPosition: () => 0,
        duration: () => 10_000,
        async start() {
          record.started += 1;
        },
        pause: () => undefined,
        seekTo: () => undefined,
        release() {
          record.released += 1;
        },
        onCompletion: () => undefined,
        onError: () => undefined,
      };
    },
  };
  return { port: port as SpeechClipPlayerPort, records };
}

interface Harness {
  readonly manager: TtsManager;
  readonly records: PlayerRecord[];
  readonly spoke: string[];
}

function build(options: {
  readonly ack: boolean;
  readonly declaresPreloading?: boolean;
  readonly edgeSource?: boolean;
}): Harness {
  const spoke: string[] = [];
  const network = {
    async edge(text: string): Promise<Uint8Array> {
      spoke.push(text);
      return new Uint8Array([0x49, 0x44, 0x33, 1, 2, 3]);
    },
    async custom(): Promise<Uint8Array> {
      return new Uint8Array([1, 2, 3]);
    },
    async voices(): Promise<EdgeVoice[]> {
      return [];
    },
  } as unknown as NetworkSpeech;
  const { port, records } = recordingPlayers(options.declaresPreloading === true);
  const holder: { manager: TtsManager | null } = { manager: null };
  const manager = new TtsManager({
    prefs: memoryPrefs(),
    network,
    engine: fakeEngine(),
    players: port,
    files: memoryFiles(),
    focus: { request: () => true, abandon: () => undefined },
    foreground: {
      start: (session: number): void => {
        if (options.ack) queueMicrotask(() => holder.manager?.serviceStarted(session));
      },
      stop: () => undefined,
    },
    media: { setPlaying: () => undefined, setMetadata: () => undefined, setHandlers: () => undefined },
    scheduler: { post: () => 0, cancel: () => undefined },
    diagnostics: { record: () => undefined },
  });
  holder.manager = manager;
  // 默认 System 源（`play()` 会先 `prepare()`）；预载用例走 Edge（`prepare()` 早退）。
  if (options.edgeSource === true) manager.selectSource(SpeechSource.Edge);
  return { manager, records, spoke };
}

function chapter(texts: readonly string[]): ListeningChapter {
  return {
    bookKey: 'book:gate',
    chapterKey: 'chapter:1',
    bookTitle: '只能一条路',
    title: '第一章',
    paragraphs: texts.map((text, index) => ({ text, start: index * 20, end: index * 20 + text.length })),
  };
}

async function flush(rounds = 80): Promise<void> {
  for (let index = 0; index < rounds; index += 1) await Promise.resolve();
}

afterEach(() => {
  resetTtsSessionCounter();
});

/* ══════════════════════ 一、前台 ack 是唯一推进路径 ══════════════════════ */

describe('`preparing` 只能由前台服务的 ack 推进', () => {
  it('Kotlin / TS 各自只有一处 `playing = true, preparing = false`，入口都是 ack', () => {
    expect(KT_TTS.split('copy(playing = true, preparing = false)').length - 1).toBe(1);
    expect(
      KT_TTS,
    ).toContain('if (!foreground || (source == SpeechSource.System && !_state.value.engineReady) || !_state.value.preparing) return');
    expect(KT_TTS).toContain('internal fun serviceStarted(id: Long): Boolean {');
    // 服务侧真的把 ack 交回管理器（`requestedOwner.serviceStarted(id)`）。
    expect(KT_SERVICE).toContain('if (requestedOwner.serviceStarted(id)) {');

    // TS：只有 `startWhenReady()` 与 `pause()` 写 `preparing: false`（后者不是推进）。
    expect(TS_TTS.split('preparing: false').length - 1).toBe(2);
    expect(TS_TTS).toContain('this.update({ playing: true, preparing: false })');
    expect(TS_TTS).toContain('this.update({ playing: false, preparing: false, buffering: null })');
    // `startWhenReady()` 的第一道闸就是前台归属。
    expect(TS_TTS).toMatch(/private startWhenReady\(\): void \{\r?\n\s+if \(!this\.foregroundStarted\) return;/);
  });

  it('System 源：引擎初始化完成不能让 `preparing` 归零（`initialized()` 不是推进路径）', async () => {
    resetTtsSessionCounter();
    const harness = build({ ack: false });
    await harness.manager.play(chapter(['第一段。']), null, 1, 1);
    await flush();

    // `play()` → `prepare()` → 引擎初始化完成。`initialized()` 也会调 `startWhenReady()`，
    // 但那时 `foregroundStarted` 仍是 false（还没有 ack），所以 `preparing` 保持为真。
    expect(harness.manager.get().engineReady).toBe(true);
    expect(harness.manager.get().preparing).toBe(true);
    expect(harness.manager.get().playing).toBe(false);

    // 错会话号：`ownsService()` 判 false，一律不推进。
    expect(harness.manager.serviceStarted(999)).toBe(false);
    expect(harness.manager.get().preparing).toBe(true);
    expect(harness.manager.get().playing).toBe(false);

    harness.manager.release();
    await flush();
  });

  it('也只有归属 ack 能把 `preparing` 翻成 `playing`（Kotlin L210-218）', async () => {
    resetTtsSessionCounter();
    const harness = build({ ack: false, edgeSource: true });
    await harness.manager.play(chapter(['第一段。']), null, 1, 1);
    await flush();
    expect(harness.manager.get().preparing).toBe(true);

    expect(harness.manager.serviceStarted(999)).toBe(false);
    expect(harness.manager.get().preparing).toBe(true);

    // 归属 ack：同一个调用里 `startWhenReady()` 把 `playing/preparing` 翻过来并立刻返回 true。
    expect(harness.manager.serviceStarted(1)).toBe(true);
    expect(harness.manager.get().preparing).toBe(false);
    expect(harness.manager.get().playing).toBe(true);

    harness.manager.release();
    await flush();
  });
});

/* ══════════════════════ 二、第二播放器的显式能力门禁 ══════════════════════ */

describe('第二播放器只在端口显式声明 `supportsPreloading` 时才创建', () => {
  it('Kotlin 无条件 `setNextMediaPlayer`；TS 的门禁在方法第一行、缺省 = 不支持', () => {
    expect(KT_TTS).toContain('current.setNextMediaPlayer(next)');
    expect(KT_TTS).toContain('val next = nextMedia?.takeIf { it.ready && (withinParagraph || (withinChapter && gapMillis == 0)) }?.player');
    expect(TS_TTS).toMatch(
      /private prepareNextPlayer\(scope: ClipScope, path: string\): void \{\r?\n\s+if \(!supportsPreloading\(this\.deps\.players\)\) return;/,
    );
    // 判据必须是「显式 true」：`undefined` 不许被读成支持。
    expect(TS_TTS).toContain('return port.supportsPreloading === true;');
  });

  it('缺省：一个播放器都不多建，但**文件**预取照常（与 Kotlin 一致）；声明 true：第二个播放器提前 open、不起播', async () => {
    resetTtsSessionCounter();
    const plain = build({ ack: true, edgeSource: true });
    await plain.manager.play(chapter(['第一段。', '第二段。']), null, 1, 1);
    await flush();
    expect(plain.records).toHaveLength(1);
    // 文件预取不受该门禁影响：第 1 段起播 + 第 2 段预取 = 两次合成。
    expect(plain.spoke).toHaveLength(2);
    plain.manager.release();

    resetTtsSessionCounter();
    const capable = build({ ack: true, edgeSource: true, declaresPreloading: true });
    await capable.manager.play(chapter(['第一段。', '第二段。']), null, 1, 1);
    await flush();
    await vi.waitFor(() => expect(capable.records).toHaveLength(2));
    // 第二个播放器已 open 下一段的文件，但**没有** start（起播仍由自动推进时接管）。
    expect(capable.records[1]?.paths).toHaveLength(1);
    expect(capable.records[1]?.started).toBe(0);
    expect(capable.records[1]?.paths[0]).not.toBe(capable.records[0]?.paths[0]);
    expect(capable.spoke).toHaveLength(2);
    capable.manager.release();
  });
});
