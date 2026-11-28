/**
 * ttsClipReleaseOnce.test.ts —— 「一个片段文件 = 一个播放器 = 一次释放」的硬约束。
 *
 * 两条相互独立的判据：
 *
 * ## 一、文件按**字节**读，且每个播放器只 open 一次（Kotlin `TtsManager.kt:322-353`）
 *
 *   Kotlin 把合成结果落成 `cacheDir/reader-speech/clip-*.wav|mp3` 的**文件**，
 *   播放器通过 `player.setDataSource(file.path)` 打开它 —— 在 WKWebView 里那个逻辑路径
 *   不是 URL，必须换成字节 + object URL（`platform/web/speechClipPlayer.ts`）。
 *   本文件在**真状态机**里跑这条链路：`deps.files` 写下去的字节必须被
 *   `deps.players` 读到，且同一份字节只读一次（一次 open = 一次读盘）。
 *
 * ## 二、每个播放器恰好 `release()` 一次
 *
 *   Kotlin `MediaPlayer.release()` 对同一句柄重复调用会抛，`closeMedia()` /
 *   `closeNextMedia()` 各管各的句柄。TS 侧有 `cancelSpeech()` / `closeMedia()` /
 *   `playClip()` 失败回滚 / `release()` 等多条路径会碰同一个句柄，所以释放必须幂等
 *   （`platform/web/speechClipPlayer.ts` 的 `released` 标志与
 *   `platform/ios-native/speechClipPlayer.ts` 的同名标志都靠这条契约）。
 *
 * 全程内存 FS + 假 Audio + 假 object URL：无网络、无真实解码。
 */
import { readFileSync } from 'node:fs';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { androidReference } from '../helpers/androidReference';
import type { ListeningChapter } from '@core/data/listeningChapter';
import { SpeechSource, type EdgeVoice, type NetworkSpeech } from '@core/data/networkSpeech';
import { TtsManager, resetTtsSessionCounter, type TtsManagerDeps } from '@core/data/ttsManager';
import { createWebSpeechClipPlayerPort } from '@platform/web/speechClipPlayer';
import type { SpeechClipPlayerPort, TtsEngine } from '@platform/interfaces';

/* ══════════════════════ Kotlin 锚点 ══════════════════════ */

const KT_TTS = readFileSync(androidReference('app/src/main/java/com/example/data/TtsManager.kt'), 'utf8');

/* ══════════════════════ 受控假 Audio ══════════════════════ */

class FakeAudio {
  static readonly all: FakeAudio[] = [];

  src = '';
  preload = '';
  currentTime = 0;
  duration = Number.NaN;

  private readonly listeners = new Map<string, Set<(event: Event) => void>>();

  static reset(): void {
    FakeAudio.all.length = 0;
  }

  addEventListener(type: string, listener: (event: Event) => void): void {
    const set = this.listeners.get(type) ?? new Set();
    set.add(listener);
    this.listeners.set(type, set);
  }

  removeEventListener(type: string, listener: (event: Event) => void): void {
    this.listeners.get(type)?.delete(listener);
  }

  load(): void {
    // 由用例手动驱动 `loadedmetadata`
  }

  play(): Promise<void> {
    return Promise.resolve();
  }

  pause(): void {
    // no-op
  }

  removeAttribute(name: string): void {
    if (name === 'src') this.src = '';
  }

  emit(type: string): void {
    for (const listener of [...(this.listeners.get(type) ?? [])]) listener(new Event(type));
  }
}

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

interface MemoryFiles {
  readonly fs: TtsManagerDeps['files'];
  readonly written: Map<string, Uint8Array>;
}

function memoryFiles(): MemoryFiles {
  const written = new Map<string, Uint8Array>();
  let counter = 0;
  return {
    written,
    fs: {
      async createTemp(suffix) {
        counter += 1;
        return `cache/reader-speech/clip-${String(counter)}${suffix}`;
      },
      async write(target, bytes) {
        written.set(target, bytes);
      },
      async delete(target) {
        written.delete(target);
      },
      async length(target) {
        return written.get(target)?.length ?? 0;
      },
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

const MP3_BYTES = new Uint8Array([0x49, 0x44, 0x33, 0x04, 0x00, 0x00, 0x00, 0xff, 0xfb, 0x90, 0x00]);

interface ClipHarness {
  readonly manager: TtsManager;
  /** 每次 `readClipFile()` 的路径（= 每次真实的 open）。 */
  readonly reads: string[];
  readonly revoked: string[];
  /** `create()` 的次数（用对象承接：要跨 await 取值，不能拷快照）。 */
  readonly created: { value: number };
}

/** `build()` 的两种合成产物：正常 MP3，或 0 字节（= 无效片段）。 */
function build(options: { readonly empty?: boolean } = {}): ClipHarness {
  const reads: string[] = [];
  const revoked: string[] = [];
  const written = memoryFiles();
  const created = { value: 0 };
  let urlSeq = 0;
  const bytes = options.empty === true ? new Uint8Array(0) : MP3_BYTES;

  const players: SpeechClipPlayerPort = createWebSpeechClipPlayerPort({
    readClipFile: async (target) => {
      reads.push(target);
      const stored = written.written.get(target);
      if (stored === undefined) throw new Error(`missing clip: ${target}`);
      return stored;
    },
    createAudio: () => {
      created.value += 1;
      const element = new FakeAudio();
      FakeAudio.all.push(element);
      // 立刻进入「已可播」状态：duration 给 10 秒，并异步派发 `loadedmetadata`。
      element.duration = 10;
      queueMicrotask(() => element.emit('loadedmetadata'));
      return element as unknown as HTMLAudioElement;
    },
    objectUrls: {
      createObjectURL: () => {
        urlSeq += 1;
        return `blob:clip-${String(urlSeq)}`;
      },
      revokeObjectURL: (url) => {
        revoked.push(url);
      },
    },
  });

  const network = {
    async edge(): Promise<Uint8Array> {
      return bytes;
    },
    async custom(): Promise<Uint8Array> {
      return bytes;
    },
    async voices(): Promise<EdgeVoice[]> {
      return [];
    },
  } as unknown as NetworkSpeech;

  const holder: { manager: TtsManager | null } = { manager: null };
  const manager = new TtsManager({
    prefs: memoryPrefs(),
    network,
    engine: fakeEngine(),
    players,
    files: written.fs,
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
  manager.selectSource(SpeechSource.Edge);
  return { manager, reads, revoked, created };
}

function chapter(texts: readonly string[]): ListeningChapter {
  return {
    bookKey: 'book:clip',
    chapterKey: 'chapter:1',
    bookTitle: '片段生命周期',
    title: '第一章',
    paragraphs: texts.map((text, index) => ({ text, start: index * 20, end: index * 20 + text.length })),
  };
}

async function flush(rounds = 120): Promise<void> {
  for (let index = 0; index < rounds; index += 1) await Promise.resolve();
}

beforeEach(() => {
  FakeAudio.reset();
});

afterEach(() => {
  resetTtsSessionCounter();
  vi.restoreAllMocks();
});

/* ══════════════════════ 一、按字节读，一次 open 一次读盘 ══════════════════════ */

describe('片段文件按字节读入（逻辑路径绝不当 URL）', () => {
  it('Kotlin：合成结果落盘、`setDataSource(file.path)`；TS 装配把同一份 FS 的 readFile 交给播放器', () => {
    expect(KT_TTS).toContain('val output = File.createTempFile("clip-", ".mp3", audioFolder)');
    expect(KT_TTS).toContain('withContext(Dispatchers.IO) { output.writeBytes(bytes) }');
    expect(KT_TTS).toContain('player.setDataSource(file.path)');
  });

  it('起播一段：读一次字节、建一个 object URL，`src` 是 blob 而不是逻辑路径', async () => {
    resetTtsSessionCounter();
    const harness = build();
    await harness.manager.play(chapter(['第一段。']), null, 1, 1);
    await flush();

    expect(harness.manager.get().playing).toBe(true);
    expect(harness.reads).toHaveLength(1);
    expect(harness.reads[0]?.startsWith('cache/reader-speech/clip-')).toBe(true);
    const element = FakeAudio.all[0];
    expect(element?.src).toBe('blob:clip-1');
    expect(element?.src).not.toContain('reader-speech');

    harness.manager.release();
    await flush();
  });
});

/* ══════════════════════ 二、每个播放器恰好释放一次 ══════════════════════ */

describe('每个播放器恰好 `release()` 一次（同一句柄的重复释放是 no-op）', () => {
  it('Kotlin 只在 `closeMedia()` / `closeNextMedia()` 各释放自己的句柄', () => {
    expect(KT_TTS).toContain('private fun closeMedia() {');
    expect(KT_TTS).toContain('player?.release()');
    expect(KT_TTS).toContain('next.player.release()');
  });

  it('起播 → 换段 → 暂停 → 释放：每个播放器只回收一次租约', async () => {
    resetTtsSessionCounter();
    const harness = build();
    await harness.manager.play(chapter(['第一段。', '第二段。']), null, 1, 1);
    await flush();
    expect(harness.reads).toHaveLength(1);

    // 换段：`seek()` → `cancelSpeech()`（关掉旧播放器）+ `speak()`（新开一个）。
    harness.manager.seek(1);
    await flush();
    expect(harness.reads).toHaveLength(2);

    // 暂停：`pause()` 再关一次 —— 旧播放器已释放，这里只关当前那个。
    harness.manager.pause();
    await flush();

    // 释放：`release()` → `stop()` → `pause()`，一路重复碰已经释放过的句柄。
    harness.manager.release();
    await flush();

    // 两个播放器 → 两个 URL → 恰好两次 revoke，且没有重复。
    expect(harness.created.value).toBe(2);
    expect(harness.revoked).toEqual(['blob:clip-1', 'blob:clip-2']);
    expect(new Set(harness.revoked).size).toBe(harness.revoked.length);
  });

  it('空片段（0 字节）在起播前被丢掉：只报一次文案、播放器一个都不建', async () => {
    resetTtsSessionCounter();
    const empty = build({ empty: true });
    await empty.manager.play(chapter(['第一段。']), null, 1, 1);
    await flush();

    expect(empty.manager.get().error).toBe('朗读请求失败');
    expect(empty.manager.get().playing).toBe(false);
    // 没有起播 → 没有 open → 没有租约可回收（也不会有人「多释放一次」）。
    expect(empty.reads).toEqual([]);
    expect(empty.revoked).toEqual([]);
    expect(empty.created.value).toBe(0);

    empty.manager.release();
    await flush();
  });
});
