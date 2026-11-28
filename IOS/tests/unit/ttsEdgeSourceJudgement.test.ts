/**
 * ttsEdgeSourceJudgement.test.ts —— 「Edge 判定看的是**片段**的来源，不是当前的来源」。
 *
 * Android 1.6.8 把 `buildClip()` 里的分派从 `selectedSource` 改成 `clip.source`
 * （`TtsManager.kt:374`，失败文案同理 `TtsManager.kt:389`）。这不是等价改写：
 * 合成在协程里跑，期间用户可能已经换过来源（`selectSource()` 会 `pause()` 并
 * `cancelSpeech()`），此时 `source` 的现值与「这一份正在合成的片段」无关。
 * 用现值分派会让**Edge 的失败**被报成「自定义语音请求失败」，反之亦然。
 *
 * 本文件钉三件事：
 *   ① Kotlin 原文确实是 `clip.source`（两处：分派 + 失败文案）；
 *   ② TS 侧同样是 `key.source`（片段的身份，`speechClipKey()` 里就有这一维）；
 *   ③ 真状态机跑两条失败路径，用户文案与片段来源一一对应。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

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
const TS_TTS = source('src/core/data/ttsManager.ts');

describe('Edge 判定钉在片段来源上（Kotlin L374 / L389）', () => {
  it('Kotlin 两处都读 `clip.source`，不是 `selectedSource`', () => {
    expect(KT_TTS).toContain('if (clip.source == SpeechSource.Edge) network.edge(clip.text, voice, clip.pace, clip.pitch)');
    expect(KT_TTS).toContain(
      'failBuild(build, if (clip.source == SpeechSource.Edge) "Edge 语音连接失败" else "自定义语音请求失败")',
    );
    // `clipFor()` 里的 `selectedSource` 只在**构造**片段时读一次（那是正确的时机）。
    expect(KT_TTS).toContain('val selectedSource = source');
    expect(KT_TTS).toContain('return SpeechClip(content, speechLocale(content), selectedSource, preferred, rate, pitch)');
  });

  it('TS 侧的同两个判据都取 `key.source`（片段身份），不是 `this.source`', () => {
    expect(TS_TTS).toContain('key.source === SpeechSource.Edge');
    expect(TS_TTS).toContain('this.deps.network.custom(text, custom, this.rate)');
    expect(TS_TTS).toContain('return selectedSource === SpeechSource.Edge ?');
    // 片段键里带着 `source` 这一维：换来源一定换键，不会命中上一来源的缓存产物。
    expect(TS_TTS).toContain('return JSON.stringify([clip.source, clip.voice, clip.pace, clip.pitch, clip.text]);');
    // `requestFailure` 的入参叫 `selectedSource`，但调用点传的是**片段**来源。
    expect(TS_TTS).toMatch(/this\.fail\(this\.requestFailure\(selectedSource\)\)/);
    expect(TS_TTS).toContain('const selectedSource = key.source;');
  });
});

/* ══════════════════════ 真状态机的两条失败路径 ══════════════════════ */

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
  const sizes = new Map<string, number>();
  let counter = 0;
  return {
    async createTemp(suffix) {
      counter += 1;
      return `/tmp/src-${String(counter)}${suffix}`;
    },
    async write(target, bytes) {
      sizes.set(target, bytes.length);
    },
    async delete(target) {
      sizes.delete(target);
    },
    async length(target) {
      return sizes.get(target) ?? 0;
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

function players(): SpeechClipPlayerPort {
  return {
    create(): SpeechClipPlayer {
      return {
        async setDataSource() {
          return 10_000;
        },
        currentPosition: () => 0,
        duration: () => 10_000,
        async start() {},
        pause: () => undefined,
        seekTo: () => undefined,
        release: () => undefined,
        onCompletion: () => undefined,
        onError: () => undefined,
      };
    },
  };
}

function chapter(): ListeningChapter {
  return {
    bookKey: 'book:source',
    chapterKey: 'chapter:1',
    bookTitle: '来源判定',
    title: '第一章',
    paragraphs: [{ text: '第一段。', start: 0, end: 4 }],
  };
}

/** 两条在线通路都立刻失败，只记录「谁被调用了」。 */
function failingNetwork(): { network: NetworkSpeech; calls: string[] } {
  const calls: string[] = [];
  const network = {
    async edge(): Promise<Uint8Array> {
      calls.push('edge');
      throw new Error('edge down');
    },
    async custom(): Promise<Uint8Array> {
      calls.push('custom');
      throw new Error('custom down');
    },
    async voices(): Promise<EdgeVoice[]> {
      return [];
    },
  };
  return { network: network as unknown as NetworkSpeech, calls };
}

function build(selected: SpeechSource): { manager: TtsManager; calls: string[] } {
  const { network, calls } = failingNetwork();
  const holder: { manager: TtsManager | null } = { manager: null };
  const manager = new TtsManager({
    prefs: memoryPrefs(),
    network,
    engine: fakeEngine(),
    players: players(),
    files: memoryFiles(),
    focus: { request: () => true, abandon: () => undefined },
    foreground: {
      start: (session: number): void => {
        queueMicrotask(() => holder.manager?.serviceStarted(session));
      },
      stop: () => undefined,
    },
    media: { setPlaying: () => undefined, setMetadata: () => undefined, setHandlers: () => undefined },
    scheduler: { post: () => 0, cancel: () => undefined },
    diagnostics: { record: () => undefined },
  });
  holder.manager = manager;
  manager.selectSource(selected);
  return { manager, calls };
}

async function flush(rounds = 120): Promise<void> {
  for (let index = 0; index < rounds; index += 1) await Promise.resolve();
}

afterEach(() => {
  resetTtsSessionCounter();
});

describe('失败文案跟着片段来源走', () => {
  it('Edge 片段失败 → 「Edge 语音连接失败」；只走 edge 通路', async () => {
    resetTtsSessionCounter();
    const harness = build(SpeechSource.Edge);
    await harness.manager.play(chapter(), null, 1, 1);
    await flush();

    expect(harness.calls).toEqual(['edge']);
    expect(harness.manager.get().error).toBe('Edge 语音连接失败');
    expect(harness.manager.get().playing).toBe(false);
    harness.manager.release();
  });

  it('Custom 片段失败 → 「自定义语音请求失败」；只走 custom 通路', async () => {
    resetTtsSessionCounter();
    const harness = build(SpeechSource.Custom);
    await harness.manager.play(chapter(), null, 1, 1);
    await flush();

    expect(harness.calls).toEqual(['custom']);
    expect(harness.manager.get().error).toBe('自定义语音请求失败');
    harness.manager.release();
  });
});
