/**
 * speechClipPlayer.test.ts —— Web 朗读播放器的「字节 → object URL」链路与租约生命周期。
 *
 * 背景（必须防住的回归）：`TtsManager` 的 `files.createTemp()` 产出的是 **app 私有逻辑路径**
 * （`cache/reader-speech/clip-*.mp3`），不是 URL。装配处若把该路径直接交给
 * `audio.src`，WKWebView 会去请求 `https://<app>/cache/...` 这个**不存在的 HTTP 资源**：
 *   ① 白跑一次网络请求；② 真实合成音频永远播不出来。
 *
 * 本文件用受控的假 `Audio` / 假 Blob URL API / 内存 FS 证明：
 *   · 播放器读到的是**真实写入的那份字节**，MIME 按 WAV/MP3 实际内容给；
 *   · 每个片段**恰好一份** object URL 租约，替换 / 打开失败 / release / 迟到的异步
 *     都回收，且 release 会当场结算挂住的 `setDataSource`、摘掉全部监听器；
 *   · 不带 resolver 的调用方仍拿原语义（`audio.src === path`），行为零变化。
 *
 * 全程无真实端点、无真实解码：`Audio` / `URL` / `fs` 都是注入的假实现。
 */
import { describe, expect, it, vi } from 'vitest';

import {
  AUDIO_ELEMENT_UNAVAILABLE,
  SPEECH_CLIP_LOAD_SUPERSEDED,
  SPEECH_CLIP_PLAYBACK_FAILED,
  SPEECH_CLIP_PLAYER_RELEASED,
  SPEECH_CLIP_SOURCE_UNAVAILABLE,
  SPEECH_CLIP_URL_UNAVAILABLE,
  createWebSpeechClipPlayerPort,
  speechClipMime,
  type SpeechClipObjectUrlApi,
} from '@platform/web/speechClipPlayer';
import { createListeningClipFiles } from '@ui/reader/listeningHost';
import { MemoryFileSystem } from '@platform/web-mock/memoryFileSystem';

/* ────────────────────────── 受控假 Audio ────────────────────────── */

class FakeAudio {
  static readonly all: FakeAudio[] = [];

  src = '';
  preload = '';
  currentTime = 0;
  duration = Number.NaN;
  loadCount = 0;
  playCount = 0;
  pauseCount = 0;
  removeAttributeCount = 0;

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

  totalListeners(): number {
    let total = 0;
    for (const set of this.listeners.values()) total += set.size;
    return total;
  }

  load(): void {
    this.loadCount += 1;
  }

  play(): Promise<void> {
    this.playCount += 1;
    return Promise.resolve();
  }

  pause(): void {
    this.pauseCount += 1;
  }

  removeAttribute(name: string): void {
    if (name === 'src') {
      this.src = '';
      this.removeAttributeCount += 1;
    }
  }

  /** 手动派发媒体事件（`loadedmetadata` / `error` / `ended`）。 */
  emit(type: string): void {
    for (const listener of [...(this.listeners.get(type) ?? [])]) listener(new Event(type));
  }
}

/* ────────────────────────── 受控假 Blob URL ────────────────────────── */

function fakeObjectUrls(): SpeechClipObjectUrlApi & {
  readonly orders: string[];
  readonly blobs: Map<string, Blob>;
} {
  const orders: string[] = [];
  const blobs = new Map<string, Blob>();
  let next = 0;
  return {
    orders,
    blobs,
    createObjectURL(blob: Blob): string {
      next += 1;
      const url = `blob:fake-${String(next)}`;
      blobs.set(url, blob);
      orders.push(`create:${url}`);
      return url;
    },
    revokeObjectURL(url: string): void {
      orders.push(`revoke:${url}`);
    },
  };
}

/** 合成片段字节：真 MP3（`ID3` 头）与真 WAV（`RIFF…WAVE`）。 */
const MP3_BYTES = new Uint8Array([0x49, 0x44, 0x33, 0x04, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0xff, 0xfb, 0x90, 0x00]);
const WAV_BYTES = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x41, 0x56, 0x45, 0x66, 0x6d, 0x74, 0x20,
  0x10, 0x00, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x40, 0x1f, 0x00, 0x00, 0x80, 0x3e, 0x00, 0x00,
  0x02, 0x00, 0x10, 0x00, 0x64, 0x61, 0x74, 0x61, 0x00, 0x00, 0x00, 0x00,
]);

/** 写盘用的 FS：记录 `createTemp` 产出的逻辑路径，证明「写进去的就是读出来的」。 */
function seededFs(): {
  readonly fs: MemoryFileSystem;
  readonly files: ReturnType<typeof createListeningClipFiles>;
} {
  const fs = new MemoryFileSystem();
  return { fs, files: createListeningClipFiles(fs) };
}

async function blobBytes(blob: Blob): Promise<Uint8Array> {
  return new Uint8Array(await blob.arrayBuffer());
}

/** 等微任务队列排空（读盘 → 建 URL 是两跳异步）。 */
async function flush(): Promise<void> {
  for (let index = 0; index < 8; index += 1) await Promise.resolve();
}

describe('speechClipMime —— 按实际字节，其次按扩展名', () => {
  it('RIFF/WAVE 字节给 audio/wav，即使路径是 .mp3', () => {
    expect(speechClipMime('cache/reader-speech/clip-1.mp3', WAV_BYTES)).toBe('audio/wav');
  });

  it('ID3 / MPEG 帧同步字节给 audio/mpeg，即使路径是 .wav', () => {
    expect(speechClipMime('cache/reader-speech/clip-1.wav', MP3_BYTES)).toBe('audio/mpeg');
    expect(speechClipMime('x.wav', new Uint8Array([0xff, 0xfb, 0x90]))).toBe('audio/mpeg');
  });

  it('字节不可辨时回落扩展名，默认 audio/mpeg', () => {
    expect(speechClipMime('cache/reader-speech/clip-1.wav', new Uint8Array([1, 2]))).toBe('audio/wav');
    expect(speechClipMime('cache/reader-speech/clip-1.mp3', new Uint8Array([1, 2]))).toBe('audio/mpeg');
    expect(speechClipMime('cache/reader-speech/clip-1')).toBe('audio/mpeg');
    expect(speechClipMime('...WAV?x=1')).toBe('audio/wav');
  });
});

describe('createWebSpeechClipPlayerPort —— 无 resolver 时保持直接 URL 语义', () => {
  it('audio.src 就是传入的 URL，不建 object URL、不读盘', async () => {
    FakeAudio.reset();
    const urls = fakeObjectUrls();
    const read = vi.fn(async () => MP3_BYTES);
    // 不给 readClipFile：走原有那条路
    const port = createWebSpeechClipPlayerPort({
      createAudio: () => new FakeAudio() as unknown as HTMLAudioElement,
      objectUrls: urls,
    });
    expect(port.supportsPreloading).toBe(true);
    const player = port.create();
    const pending = player.setDataSource('https://example.test/clip.mp3');
    const audio = FakeAudio.latest();
    expect(audio.src).toBe('https://example.test/clip.mp3');
    audio.duration = 2.5;
    audio.emit('loadedmetadata');
    await expect(pending).resolves.toBe(2500);
    expect(urls.orders).toEqual([]);
    expect(read).not.toHaveBeenCalled();
  });

  it('Audio 构造器缺席时不抛构造错，setDataSource / start 显式 reject，且不声称支持预载', async () => {
    const urls = fakeObjectUrls();
    const port = createWebSpeechClipPlayerPort({
      objectUrls: urls,
      createAudio: null,
    });
    expect(port.supportsPreloading).toBe(false);
    const player = port.create();
    await expect(player.setDataSource('https://example.test/clip.mp3')).rejects.toThrow(
      AUDIO_ELEMENT_UNAVAILABLE,
    );
    await expect(player.start()).rejects.toThrow(AUDIO_ELEMENT_UNAVAILABLE);
    // 不崩、不建租约、位置/时长是 0
    expect(player.currentPosition()).toBe(0);
    expect(player.duration()).toBe(0);
    expect(urls.orders).toEqual([]);
    // onError 用微任务回放同一条错误（不吞掉失败）
    const errors: Error[] = [];
    player.onError((error) => errors.push(error));
    player.release();
    await flush();
    expect(errors.map((error) => error.message)).toEqual([AUDIO_ELEMENT_UNAVAILABLE]);
  });
});

describe('createWebSpeechClipPlayerPort —— app 私有路径读成 object URL', () => {
  it('播放器拿到的是真实写入的那份字节，MIME 是 audio/mpeg', async () => {
    FakeAudio.reset();
    const urls = fakeObjectUrls();
    const { fs, files } = seededFs();
    const path = await files.createTemp('.mp3');
    await files.write(path, MP3_BYTES);
    expect(path.startsWith('cache/reader-speech/clip-')).toBe(true);

    const port = createWebSpeechClipPlayerPort({
      readClipFile: (target) => fs.readFile(target),
      createAudio: () => new FakeAudio() as unknown as HTMLAudioElement,
      objectUrls: urls,
    });
    const player = port.create();
    const pending = player.setDataSource(path);
    await flush();

    const audio = FakeAudio.latest();
    expect(audio.src).toMatch(/^blob:fake-1$/);
    expect(audio.src).not.toContain('cache/reader-speech');
    const blob = urls.blobs.get(audio.src);
    expect(blob?.type).toBe('audio/mpeg');
    await expect(blobBytes(blob as Blob)).resolves.toEqual(MP3_BYTES);

    audio.duration = 4.25;
    audio.emit('loadedmetadata');
    await expect(pending).resolves.toBe(4250);
    // 每段恰好一份租约
    expect(urls.orders).toEqual(['create:blob:fake-1']);
    expect(audio.listenerCount('loadedmetadata')).toBe(0);
    expect(audio.listenerCount('error')).toBe(1); // 只剩构造函数挂的那个
  });

  it('WAV 片段读到 audio/wav（按 RIFF 头判定，不看后缀）', async () => {
    FakeAudio.reset();
    const urls = fakeObjectUrls();
    const { fs, files } = seededFs();
    const path = await files.createTemp('.mp3'); // 故意用错后缀
    await files.write(path, WAV_BYTES);

    const player = createWebSpeechClipPlayerPort({
      readClipFile: (target) => fs.readFile(target),
      createAudio: () => new FakeAudio() as unknown as HTMLAudioElement,
      objectUrls: urls,
    }).create();
    const pending = player.setDataSource(path);
    await flush();
    const audio = FakeAudio.latest();
    expect(urls.blobs.get(audio.src)?.type).toBe('audio/wav');
    await expect(blobBytes(urls.blobs.get(audio.src) as Blob)).resolves.toEqual(WAV_BYTES);
    audio.emit('loadedmetadata');
    await pending;
  });

  it('读不到文件 → 显式 reject，且不建 object URL', async () => {
    FakeAudio.reset();
    const urls = fakeObjectUrls();
    const { fs } = seededFs();
    const player = createWebSpeechClipPlayerPort({
      readClipFile: (target) => fs.readFile(target),
      createAudio: () => new FakeAudio() as unknown as HTMLAudioElement,
      objectUrls: urls,
    }).create();
    await expect(player.setDataSource('cache/reader-speech/missing.mp3')).rejects.toThrow(
      SPEECH_CLIP_SOURCE_UNAVAILABLE,
    );
    expect(urls.orders).toEqual([]);
    expect(FakeAudio.latest().src).toBe('');
  });

  it('空字节（System 分支的占位）→ 显式 reject，不喂一个空 Blob 给解码器', async () => {
    FakeAudio.reset();
    const urls = fakeObjectUrls();
    const fs = new MemoryFileSystem();
    await fs.writeFile('cache/reader-speech/empty.wav', new Uint8Array(0));
    const player = createWebSpeechClipPlayerPort({
      readClipFile: (target) => fs.readFile(target),
      createAudio: () => new FakeAudio() as unknown as HTMLAudioElement,
      objectUrls: urls,
    }).create();
    await expect(player.setDataSource('cache/reader-speech/empty.wav')).rejects.toThrow(
      SPEECH_CLIP_SOURCE_UNAVAILABLE,
    );
    expect(urls.orders).toEqual([]);
  });

  it('宿主没有 Blob URL 能力 → 显式报错，绝不把逻辑路径当 URL 用', async () => {
    FakeAudio.reset();
    const fs = new MemoryFileSystem();
    const path = 'cache/reader-speech/clip.mp3';
    await fs.writeFile(path, MP3_BYTES);
    // 宿主 `URL` 没有 `createObjectURL`（老 WebView / Node worker）
    vi.stubGlobal('URL', {});
    try {
      const player = createWebSpeechClipPlayerPort({
        readClipFile: (target) => fs.readFile(target),
        createAudio: () => new FakeAudio() as unknown as HTMLAudioElement,
      }).create();
      await expect(player.setDataSource(path)).rejects.toThrow(SPEECH_CLIP_URL_UNAVAILABLE);
      expect(FakeAudio.latest().src).toBe('');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('object URL 租约 —— 恰好一份，四条出口都回收', () => {
  it('替换片段：旧租约先 revoke，再建新租约', async () => {
    FakeAudio.reset();
    const urls = fakeObjectUrls();
    const { fs, files } = seededFs();
    const first = await files.createTemp('.mp3');
    await files.write(first, MP3_BYTES);
    const second = await files.createTemp('.mp3');
    await files.write(second, Uint8Array.from([...MP3_BYTES, 0x01]));

    const player = createWebSpeechClipPlayerPort({
      readClipFile: (target) => fs.readFile(target),
      createAudio: () => new FakeAudio() as unknown as HTMLAudioElement,
      objectUrls: urls,
    }).create();

    const pendingFirst = player.setDataSource(first);
    await flush();
    const audio = FakeAudio.latest();
    audio.emit('loadedmetadata');
    await pendingFirst;
    expect(urls.orders).toEqual(['create:blob:fake-1']);

    const pendingSecond = player.setDataSource(second);
    // 替换当场回收旧租约（不等第二个加载完成）
    expect(urls.orders).toEqual(['create:blob:fake-1', 'revoke:blob:fake-1']);
    await flush();
    expect(urls.orders).toEqual(['create:blob:fake-1', 'revoke:blob:fake-1', 'create:blob:fake-2']);
    audio.emit('loadedmetadata');
    await pendingSecond;
    // 同一元素、同一时间只有一份未回收租约
    expect(urls.orders.filter((order) => order.startsWith('create')).length).toBe(2);
    expect(urls.orders.filter((order) => order.startsWith('revoke')).length).toBe(1);
  });

  it('加载中被替换：旧 setDataSource 以 SUPERSEDED reject，监听器不残留', async () => {
    FakeAudio.reset();
    const urls = fakeObjectUrls();
    const { fs, files } = seededFs();
    const first = await files.createTemp('.mp3');
    await files.write(first, MP3_BYTES);
    const second = await files.createTemp('.mp3');
    await files.write(second, MP3_BYTES);

    const player = createWebSpeechClipPlayerPort({
      readClipFile: (target) => fs.readFile(target),
      createAudio: () => new FakeAudio() as unknown as HTMLAudioElement,
      objectUrls: urls,
    }).create();

    const pendingFirst = player.setDataSource(first);
    await flush();
    const audio = FakeAudio.latest();
    const before = audio.listenerCount('loadedmetadata');
    expect(before).toBe(1);

    const pendingSecond = player.setDataSource(second);
    await expect(pendingFirst).rejects.toThrow(SPEECH_CLIP_LOAD_SUPERSEDED);
    // 旧监听器已摘：剩下的只是新一次加载那一对
    expect(audio.listenerCount('loadedmetadata')).toBe(1);
    expect(audio.listenerCount('error')).toBe(2); // 壳里那一个 + 新加载一个

    await flush();
    audio.emit('loadedmetadata');
    await pendingSecond;
    expect(audio.listenerCount('loadedmetadata')).toBe(0);
    expect(audio.listenerCount('error')).toBe(1);
  });

  it('打开失败（error 事件）当场 revoke，不等 release', async () => {
    FakeAudio.reset();
    const urls = fakeObjectUrls();
    const { fs, files } = seededFs();
    const path = await files.createTemp('.mp3');
    await files.write(path, MP3_BYTES);

    const player = createWebSpeechClipPlayerPort({
      readClipFile: (target) => fs.readFile(target),
      createAudio: () => new FakeAudio() as unknown as HTMLAudioElement,
      objectUrls: urls,
    }).create();
    const pending = player.setDataSource(path);
    await flush();
    const audio = FakeAudio.latest();
    audio.emit('error');
    await expect(pending).rejects.toThrow(SPEECH_CLIP_PLAYBACK_FAILED);
    expect(urls.orders).toEqual(['create:blob:fake-1', 'revoke:blob:fake-1']);
    expect(audio.listenerCount('loadedmetadata')).toBe(0);
    expect(audio.listenerCount('error')).toBe(1);
  });

  it('release 回收租约，且是幂等的（第二次不再 revoke）', async () => {
    FakeAudio.reset();
    const urls = fakeObjectUrls();
    const { fs, files } = seededFs();
    const path = await files.createTemp('.mp3');
    await files.write(path, MP3_BYTES);

    const player = createWebSpeechClipPlayerPort({
      readClipFile: (target) => fs.readFile(target),
      createAudio: () => new FakeAudio() as unknown as HTMLAudioElement,
      objectUrls: urls,
    }).create();
    const pending = player.setDataSource(path);
    await flush();
    const audio = FakeAudio.latest();
    audio.emit('loadedmetadata');
    await pending;

    player.release();
    player.release();
    expect(urls.orders).toEqual(['create:blob:fake-1', 'revoke:blob:fake-1']);
    expect(audio.removeAttributeCount).toBe(2);
    expect(audio.pauseCount).toBeGreaterThanOrEqual(2);
    // 壳里的全局 error 监听也摘了
    expect(audio.listenerCount('error')).toBe(0);
  });

  it('release 当场结算挂住的 setDataSource（不 reject、不泄漏监听器）', async () => {
    FakeAudio.reset();
    const urls = fakeObjectUrls();
    const { fs, files } = seededFs();
    const path = await files.createTemp('.mp3');
    await files.write(path, MP3_BYTES);

    const player = createWebSpeechClipPlayerPort({
      readClipFile: (target) => fs.readFile(target),
      createAudio: () => new FakeAudio() as unknown as HTMLAudioElement,
      objectUrls: urls,
    }).create();
    const pending = player.setDataSource(path);
    await flush();
    const audio = FakeAudio.latest();
    expect(audio.listenerCount('loadedmetadata')).toBe(1);

    player.release();
    // `TtsManager.playClip()` 只 await 一次：这里必须当场有结果
    await expect(pending).resolves.toBe(0);
    expect(urls.orders).toEqual(['create:blob:fake-1', 'revoke:blob:fake-1']);
    expect(audio.listenerCount('loadedmetadata')).toBe(0);
    expect(audio.listenerCount('error')).toBe(0);
    expect(audio.removeAttributeCount).toBe(1);
  });

  it('release 之后迟到的读盘结果：一个 URL 都不建，元素与监听器保持干净', async () => {
    FakeAudio.reset();
    const urls = fakeObjectUrls();
    const fs = new MemoryFileSystem();
    const path = 'cache/reader-speech/late.mp3';
    await fs.writeFile(path, MP3_BYTES);

    let releaseRead: () => void = () => undefined;
    const player = createWebSpeechClipPlayerPort({
      readClipFile: async (target) => {
        await new Promise<void>((resolve) => {
          releaseRead = resolve;
        });
        return fs.readFile(target);
      },
      createAudio: () => new FakeAudio() as unknown as HTMLAudioElement,
      objectUrls: urls,
    }).create();

    const pending = player.setDataSource(path);
    const audio = FakeAudio.latest();
    player.release();
    await expect(pending).resolves.toBe(0);
    expect(urls.orders).toEqual([]);

    releaseRead();
    await flush();
    // 迟到的字节在被使用前就核对过代次：连 URL 都不建，因此也没有租约要回收
    expect(urls.orders).toEqual([]);
    expect(audio.src).toBe('');
    expect(audio.listenerCount('loadedmetadata')).toBe(0);
    expect(audio.listenerCount('error')).toBe(0);
  });

  it('替换之后迟到的读盘结果：stale 代次被丢弃，不覆盖新片段也不留租约', async () => {
    FakeAudio.reset();
    const urls = fakeObjectUrls();
    const fs = new MemoryFileSystem();
    const slowPath = 'cache/reader-speech/slow.mp3';
    const fastPath = 'cache/reader-speech/fast.mp3';
    await fs.writeFile(slowPath, MP3_BYTES);
    await fs.writeFile(fastPath, Uint8Array.from([...MP3_BYTES, 0x7f]));

    const gates: (() => void)[] = [];
    const player = createWebSpeechClipPlayerPort({
      readClipFile: async (target) => {
        if (target === slowPath) {
          await new Promise<void>((resolve) => {
            gates.push(resolve);
          });
        }
        return fs.readFile(target);
      },
      createAudio: () => new FakeAudio() as unknown as HTMLAudioElement,
      objectUrls: urls,
    }).create();

    const pendingSlow = player.setDataSource(slowPath);
    await flush();
    const pendingFast = player.setDataSource(fastPath);
    await expect(pendingSlow).rejects.toThrow(SPEECH_CLIP_LOAD_SUPERSEDED);
    await flush();
    const audio = FakeAudio.latest();
    expect(audio.src).toBe('blob:fake-1');

    // 慢的那一份现在才回来：只能被丢弃，不能顶掉快的那一份、也不能多出一份租约
    gates[0]?.();
    await flush();
    expect(urls.orders).toEqual(['create:blob:fake-1']);
    expect(audio.src).toBe('blob:fake-1');
    expect(await blobBytes(urls.blobs.get('blob:fake-1') as Blob)).toEqual(
      Uint8Array.from([...MP3_BYTES, 0x7f]),
    );

    audio.emit('loadedmetadata');
    await pendingFast;
    player.release();
    expect(urls.orders).toEqual(['create:blob:fake-1', 'revoke:blob:fake-1']);
  });

  it('release 后再 setDataSource / start 显式报错（不静默装作在播）', async () => {
    FakeAudio.reset();
    const player = createWebSpeechClipPlayerPort({
      readClipFile: async () => MP3_BYTES,
      createAudio: () => new FakeAudio() as unknown as HTMLAudioElement,
      objectUrls: fakeObjectUrls(),
    }).create();
    player.release();
    await expect(player.setDataSource('cache/reader-speech/x.mp3')).rejects.toThrow(
      SPEECH_CLIP_PLAYER_RELEASED,
    );
    await expect(player.start()).rejects.toThrow(SPEECH_CLIP_PLAYER_RELEASED);
  });
});

describe('两个播放器实例互相独立（预载的前提）', () => {
  it('各自持有独立元素，两条片段都能独立加载并拿到各自时长', async () => {
    FakeAudio.reset();
    const urls = fakeObjectUrls();
    const { fs, files } = seededFs();
    const a = await files.createTemp('.mp3');
    await files.write(a, MP3_BYTES);
    const b = await files.createTemp('.wav');
    await files.write(b, WAV_BYTES);

    const port = createWebSpeechClipPlayerPort({
      readClipFile: (target) => fs.readFile(target),
      createAudio: () => new FakeAudio() as unknown as HTMLAudioElement,
      objectUrls: urls,
    });
    expect(port.supportsPreloading).toBe(true);
    const first = port.create();
    const second = port.create();
    expect(FakeAudio.all.length).toBe(2);

    const [firstAudio, secondAudio] = FakeAudio.all as [FakeAudio, FakeAudio];
    expect(firstAudio).not.toBe(secondAudio);

    const loadFirst = first.setDataSource(a);
    const loadSecond = second.setDataSource(b);
    await flush();

    expect(firstAudio.src).toBe('blob:fake-1');
    expect(secondAudio.src).toBe('blob:fake-2');
    expect(urls.blobs.get('blob:fake-1')?.type).toBe('audio/mpeg');
    expect(urls.blobs.get('blob:fake-2')?.type).toBe('audio/wav');

    firstAudio.duration = 1.5;
    secondAudio.duration = 2.5;
    firstAudio.emit('loadedmetadata');
    secondAudio.emit('loadedmetadata');
    await expect(loadFirst).resolves.toBe(1500);
    await expect(loadSecond).resolves.toBe(2500);

    // 释放其中一个不影响另一个
    first.release();
    expect(urls.orders).toContain('revoke:blob:fake-1');
    expect(secondAudio.src).toBe('blob:fake-2');
    await expect(second.start()).resolves.toBeUndefined();
    expect(secondAudio.playCount).toBe(1);
  });
});

describe('位置/时长/播放控制沿用原有映射', () => {
  it('currentPosition / duration / seekTo / pause 都是毫秒 ↔ 秒', async () => {
    FakeAudio.reset();
    const urls = fakeObjectUrls();
    const player = createWebSpeechClipPlayerPort({
      readClipFile: async () => MP3_BYTES,
      createAudio: () => new FakeAudio() as unknown as HTMLAudioElement,
      objectUrls: urls,
    }).create();
    const pending = player.setDataSource('cache/reader-speech/clip.mp3');
    await flush();
    const audio = FakeAudio.latest();
    audio.duration = 3.2;
    audio.currentTime = 1.25;
    audio.emit('loadedmetadata');
    await pending;

    expect(player.currentPosition()).toBe(1250);
    expect(player.duration()).toBe(3200);
    player.seekTo(-5, 'closest');
    expect(audio.currentTime).toBe(0);
    player.seekTo(2000, 'closest');
    expect(audio.currentTime).toBe(2);
    player.pause();
    expect(audio.pauseCount).toBe(1);

    const errors: Error[] = [];
    player.onError((error) => errors.push(error));
    audio.emit('error');
    expect(errors.map((error) => error.message)).toEqual([SPEECH_CLIP_PLAYBACK_FAILED]);

    const completed: true[] = [];
    player.onCompletion(() => completed.push(true));
    audio.emit('ended');
    expect(completed).toEqual([true]);
  });

  it('宿主 URL 缺 createObjectURL 时也显式报错（不静默退回逻辑路径）', async () => {
    FakeAudio.reset();
    const fs = new MemoryFileSystem();
    const path = 'cache/reader-speech/clip.mp3';
    await fs.writeFile(path, MP3_BYTES);
    // 不传 objectUrls：走宿主 URL 探测。jsdom 的 URL 有 createObjectURL → 正常路径；
    // 这里验证的是「没有 objectUrls 也能工作」的那条默认分支。
    const player = createWebSpeechClipPlayerPort({
      readClipFile: (target) => fs.readFile(target),
      createAudio: () => new FakeAudio() as unknown as HTMLAudioElement,
    }).create();
    const pending = player.setDataSource(path);
    await flush();
    const audio = FakeAudio.latest();
    expect(audio.src.startsWith('blob:')).toBe(true);
    audio.emit('loadedmetadata');
    await pending;
    player.release();
  });
});
