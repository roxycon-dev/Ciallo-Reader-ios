/**
 * listeningHostClips.test.ts —— 「写进 FS 的那份字节，播放器真的能拿到」这条链路的接线测试。
 *
 * 回归的 bug（本文件就是它的防线）：
 *   `createClipFiles()` 产出 app 私有逻辑路径 `cache/reader-speech/clip-…mp3`，
 *   而 `getListeningManager()` 给的却是**不带 resolver** 的
 *   `createWebSpeechClipPlayerPort()` —— 于是 `speechClipPlayer` 把那个逻辑路径
 *   直接赋给 `audio.src`，WKWebView 当相对 URL 去请求一个不存在的 HTTP 资源，
 *   真实落盘的合成音频永远播不出来。
 *
 * 这里断言的是**接线本身**（不是播放器的内部实现）：
 *   · `createListeningManagerDeps()` 交出的 `players` 带 `supportsPreloading: true`；
 *   · 它交出的 `players` 与 `files` 共用同一个 FS —— 往 `files` 写进去的字节，
 *     经 `players.create().setDataSource()` 后成为 `audio.src` 上的 object URL，
 *     其 Blob 内容与写入字节逐字节相等，且 `src` 绝不是那条逻辑路径；
 *   · 两个播放器实例各自独立加载（预载的前提）。
 *
 * 全程用内存 FS + 假 Audio + 假 Blob URL，无网络、无真实解码。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { PlatformBundle } from '@platform/index';
import type { FileSystemApi, TtsEngine } from '@platform/interfaces';
import { MemoryFileSystem } from '@platform/web-mock/memoryFileSystem';
import {
  LISTENING_CLIP_DIR,
  createListeningClipFiles,
  createListeningManagerDeps,
  createListeningPlayers,
  getListeningManager,
  resetListeningManager,
} from '@ui/reader/listeningHost';

/* ────────────────────────── 受控假 Audio ────────────────────────── */

class FakeAudio {
  static readonly all: FakeAudio[] = [];

  src = '';
  preload = '';
  currentTime = 0;
  duration = Number.NaN;
  playCount = 0;

  private readonly listeners = new Map<string, Set<(event: Event) => void>>();

  constructor() {
    FakeAudio.all.push(this);
  }

  static reset(): void {
    FakeAudio.all.length = 0;
  }

  static latest(): FakeAudio {
    const audio = FakeAudio.all.at(-1);
    if (audio === undefined) throw new Error('还没有创建过 FakeAudio');
    return audio;
  }

  addEventListener(type: string, listener: (event: Event) => void): void {
    const set = this.listeners.get(type) ?? new Set();
    set.add(listener);
    this.listeners.set(type, set);
  }

  removeEventListener(type: string, listener: (event: Event) => void): void {
    this.listeners.get(type)?.delete(listener);
  }

  listenerCount(type: string): number {
    return this.listeners.get(type)?.size ?? 0;
  }

  load(): void {
    // 预载由测试手动驱动 `loadedmetadata`
  }

  play(): Promise<void> {
    this.playCount += 1;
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

const MP3_BYTES = new Uint8Array([0x49, 0x44, 0x33, 0x04, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0xff, 0xfb, 0x90, 0x00]);
const WAV_BYTES = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x41, 0x56, 0x45, 0x66, 0x6d, 0x74, 0x20,
  0x10, 0x00, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x40, 0x1f, 0x00, 0x00, 0x80, 0x3e, 0x00, 0x00,
  0x02, 0x00, 0x10, 0x00, 0x64, 0x61, 0x74, 0x61, 0x00, 0x00, 0x00, 0x00,
]);

async function flush(): Promise<void> {
  for (let index = 0; index < 8; index += 1) await Promise.resolve();
}

/** 装假 `Audio` / 假 Blob URL，返回租约流水。 */
function stubMediaGlobals(): { readonly created: { url: string; blob: Blob }[]; readonly revoked: string[] } {
  const created: { url: string; blob: Blob }[] = [];
  const revoked: string[] = [];
  let next = 0;
  // 构造器直接返回受控假元素（JS 允许构造器返回对象）
  vi.stubGlobal('Audio', function FakeAudioCtor() {
    return new FakeAudio() as unknown as HTMLAudioElement;
  } as unknown as typeof Audio);
  vi.stubGlobal('URL', {
    createObjectURL: (blob: Blob) => {
      next += 1;
      const url = `blob:host-${String(next)}`;
      created.push({ url, blob });
      return url;
    },
    revokeObjectURL: (url: string) => {
      revoked.push(url);
    },
  });
  return { created, revoked };
}

/** `createListeningManagerDeps` 只碰 `fs` / `tts`（`http` 是懒的），其余端口不会被读到。 */
function fakePlatform(fs: FileSystemApi): PlatformBundle {
  const tts: TtsEngine = {
    speak: async () => undefined,
    stop: async () => undefined,
    pause: async () => undefined,
    resume: async () => undefined,
    getVoices: async () => [],
  };
  return {
    fs,
    tts,
    http: {
      request: async () => ({ status: 500, headers: {}, body: new Uint8Array(0), url: 'about:blank' }),
    },
  } as unknown as PlatformBundle;
}

beforeEach(() => {
  FakeAudio.reset();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  FakeAudio.reset();
  resetListeningManager();
});

describe('listeningHost 的 FS ↔ 播放器接线', () => {
  it('createListeningPlayers 读的正是 createListeningClipFiles 写的那份字节', async () => {
    const { created, revoked } = stubMediaGlobals();

    const fs = new MemoryFileSystem();
    const files = createListeningClipFiles(fs);
    const players = createListeningPlayers(fs);
    expect(players.supportsPreloading).toBe(true);

    const mp3Path = await files.createTemp('.mp3');
    expect(mp3Path.startsWith(`cache/${LISTENING_CLIP_DIR}/clip-`)).toBe(true);
    await files.write(mp3Path, MP3_BYTES);
    const wavPath = await files.createTemp('.wav');
    await files.write(wavPath, WAV_BYTES);

    const first = players.create();
    const second = players.create();
    expect(FakeAudio.all.length).toBe(2);

    const loadFirst = first.setDataSource(mp3Path);
    const loadSecond = second.setDataSource(wavPath);
    await flush();

    // 两个实例各自持有独立元素、各自一份租约
    expect(created.length).toBe(2);
    expect(created[0]?.blob.type).toBe('audio/mpeg');
    expect(created[1]?.blob.type).toBe('audio/wav');
    const firstBytes = new Uint8Array(await (created[0]?.blob.arrayBuffer() as Promise<ArrayBuffer>));
    const secondBytes = new Uint8Array(await (created[1]?.blob.arrayBuffer() as Promise<ArrayBuffer>));
    expect(firstBytes).toEqual(MP3_BYTES);
    expect(secondBytes).toEqual(WAV_BYTES);

    const [audioA, audioB] = FakeAudio.all as [FakeAudio, FakeAudio];
    // 关键断言：src 是 object URL，绝不是 app 私有逻辑路径
    expect(audioA.src).toBe('blob:host-1');
    expect(audioB.src).toBe('blob:host-2');
    expect(audioA.src).not.toContain(LISTENING_CLIP_DIR);

    audioA.duration = 1.25;
    audioB.duration = 2.5;
    audioA.emit('loadedmetadata');
    audioB.emit('loadedmetadata');
    await expect(loadFirst).resolves.toBe(1250);
    await expect(loadSecond).resolves.toBe(2500);

    first.release();
    expect(revoked).toEqual(['blob:host-1']);
    // 释放 A 不影响 B 的租约与状态
    expect(audioB.src).toBe('blob:host-2');
    await expect(second.start()).resolves.toBeUndefined();
    expect(audioB.playCount).toBe(1);
    second.release();
    expect(revoked).toEqual(['blob:host-1', 'blob:host-2']);
  });

  it('createListeningManagerDeps 交出的 players 能读它自己 files 写下的片段', async () => {
    const { created } = stubMediaGlobals();
    const fs = new MemoryFileSystem();
    const deps = createListeningManagerDeps(fakePlatform(fs), { fs });

    // core 侧消费的正是这个可选声明
    expect(deps.players.supportsPreloading).toBe(true);

    const path = await deps.files.createTemp('.mp3');
    await deps.files.write(path, MP3_BYTES);
    expect(await deps.files.length(path)).toBe(MP3_BYTES.length);

    const player = deps.players.create();
    const pending = player.setDataSource(path);
    await flush();
    const audio = FakeAudio.latest();
    expect(audio.src.startsWith('blob:')).toBe(true);
    expect(audio.src).not.toContain(path);
    expect(new Uint8Array(await (created[0]?.blob.arrayBuffer() as Promise<ArrayBuffer>))).toEqual(MP3_BYTES);
    audio.duration = 1;
    audio.emit('loadedmetadata');
    await expect(pending).resolves.toBe(1000);
    player.release();
  });

  it('getListeningManager 复用单例（不会重复装配出第二份播放器端口）', () => {
    stubMediaGlobals();
    const fs = new MemoryFileSystem();
    const manager = getListeningManager({ fs });
    expect(manager).toBeDefined();
    expect(getListeningManager()).toBe(manager);
  });
});

/* ────────────────────── length() 的大小快路径 ────────────────────── */

/** `length` 之外的成员一律不可用：只证长度查询本身，任何误用都会直接抛错。 */
function inertFs(overrides: Partial<FileSystemApi>): FileSystemApi {
  const unused = (name: string) => () => Promise.reject(new Error(`不该调用 fs.${name}`));
  return {
    readFile: unused('readFile'),
    writeFile: unused('writeFile'),
    exists: unused('exists'),
    delete: unused('delete'),
    list: unused('list'),
    ...overrides,
  } as FileSystemApi;
}

describe('createListeningClipFiles.length 只查大小、不解码整段音频', () => {
  it('宿主有 size 时直接用它，且绝不调用 readFile', async () => {
    const size = vi.fn(async () => 4096);
    // readFile 保持「致命」默认实现：一旦被调用，用例立刻失败
    const fs = inertFs({ size });
    const files = createListeningClipFiles(fs);

    await expect(files.length('cache/reader-speech/clip-1.mp3')).resolves.toBe(4096);
    expect(size).toHaveBeenCalledTimes(1);
    expect(size).toHaveBeenCalledWith('cache/reader-speech/clip-1.mp3');
  });

  it('缓存里有多个片段时，逐个查长度也一次都不读文件（淘汰路径的核心）', async () => {
    const sizes = new Map<string, number>([
      ['cache/reader-speech/clip-1.mp3', 12],
      ['cache/reader-speech/clip-2.mp3', 34],
    ]);
    const size = vi.fn(async (path: string) => {
      const value = sizes.get(path);
      if (value === undefined) throw new Error('file not found');
      return value;
    });
    const files = createListeningClipFiles(inertFs({ size }));

    let total = 0;
    for (const path of sizes.keys()) total += await files.length(path);
    expect(total).toBe(46);
    expect(size).toHaveBeenCalledTimes(2);
  });

  it('缺失的文件返回 0（保留原语义），且不会退回整文件读取', async () => {
    const size = vi.fn(async () => {
      throw new Error('file not found');
    });
    const files = createListeningClipFiles(inertFs({ size }));

    await expect(files.length('cache/reader-speech/gone.mp3')).resolves.toBe(0);
    expect(size).toHaveBeenCalledTimes(1);
  });

  it('宿主没有 size 时才退回 readFile，字节数语义不变', async () => {
    const readFile = vi.fn(async () => new Uint8Array(7));
    const files = createListeningClipFiles(inertFs({ readFile }));

    await expect(files.length('cache/reader-speech/clip-9.mp3')).resolves.toBe(7);
    expect(readFile).toHaveBeenCalledTimes(1);
  });

  it('没有 size 且文件缺失时仍返回 0', async () => {
    const readFile = vi.fn(async () => {
      throw new Error('file not found');
    });
    const files = createListeningClipFiles(inertFs({ readFile }));

    await expect(files.length('cache/reader-speech/gone.mp3')).resolves.toBe(0);
  });

  it('真实内存 FS 上：长度正确，且 size 命中后 readFile 未被调用', async () => {
    const fs = new MemoryFileSystem();
    const files = createListeningClipFiles(fs);
    const path = await files.createTemp('.mp3');
    await files.write(path, MP3_BYTES);

    const readSpy = vi.spyOn(fs, 'readFile');
    const sizeSpy = vi.spyOn(fs, 'size');

    await expect(files.length(path)).resolves.toBe(MP3_BYTES.length);
    expect(sizeSpy).toHaveBeenCalledWith(path);
    expect(readSpy).not.toHaveBeenCalled();

    await expect(files.length(`${LISTENING_CLIP_DIR}/missing.mp3`)).resolves.toBe(0);
  });
});
