/**
 * WKWebView 读取「app 私有合成音频」的验收 —— 真链路，不是替身。
 *
 * 要证的那条链路（`tts-clip-file-runtime` 修的就是它）
 * ────────────────────────────────────────────────────
 *   `listeningHost` 的 `TtsClipFileSystem.createTemp()` 产出的是**app 私有逻辑路径**
 *   （`cache/reader-speech/clip-….wav`，Capacitor `Directory.Data` 下的相对名），
 *   不是 URL。它必须由 `platform.fs.readFile` 读成字节 → `Blob(audio/wav)` →
 *   `URL.createObjectURL` → `audio.src`，才能被 WKWebView 解码。
 *
 *   修之前：路径被直接塞进 `audio.src`，WKWebView 于是对着
 *   `capacitor://localhost/cache/reader-speech/clip-….wav` 发一次**不存在的**请求，
 *   合成音频永远播不出来，而且每次起播都白跑一次网络。本探针把这件事变成可判定的：
 *   ① `audio.src` 必须是 `blob:`；② 私有路径只经 `readClipFile` 被读；③ 本轮 nonce 的
 *   唯一片段名不得出现在资源计时条目里（= WKWebView 没有为它发出网络请求）。
 *
 * 为什么复用应用自己的实现
 * ────────────────────────
 *   `createListeningClipFiles`（`@ui/reader/listeningHost`）与
 *   `createWebSpeechClipPlayerPort`（`@platform/web/speechClipPlayer`）就是听书装配
 *   （`getListeningManager()`）用的那两个函数，`readClipFile` 也照抄那边那一行
 *   `(path) => fs.readFile(path)`。这里**不**另写 FS、不另写 MIME 嗅探、不另写
 *   object URL 生命周期 —— 验收对象就是应用那条路径本身。
 *
 *   这两个模块的契约归 source worker（`tts-clip-file-runtime`）所有，故用**动态导入 +
 *   窄形状**读取：多导出 / 重排不会弄坏本文件；一旦那两个入口消失，探针**当场报错**，
 *   绝不本地补一份等价物假装通过。运行期载入（而非顶层 import）同样是为了不给平台层
 *   新增一条指向 UI 层的静态依赖边 —— 与 `nativeShelfCoverProbe.ts` 取
 *   `@ui/components/wenku/shelfCoverImage` 的手法一致。
 *
 * 租约（object URL 生命周期）
 * ──────────────────────────
 *   计数用的是**真实** `URL.createObjectURL` / `URL.revokeObjectURL`（原样转调再把调用
 *   记下来），所以断言的是真 URL 的真次数：每段恰好一份、替换时先回收旧的、`release()`
 *   回收当前这一份、重复 `release()` 不再 revoke。
 *
 * 播放 vs 只解码
 * ──────────────
 *   元数据（时长）在任何情况下都必须解出来；`start()` 只作为**运行时自证**：
 *   - 起播成功且播放头前进 → 报告 `playback verified`；
 *   - 被媒体激活策略拒绝（`NotAllowedError`）→ 如实报告 `decode-only`，不算失败
 *     （那是宿主策略，不是本链路的问题；也**不**为了换取起播去改任何 app 策略）；
 *   - 其它起播失败 → 直接判失败（解码已通过，此时失败就是真问题）。
 *
 *   之所以「不改策略也**可能**起播成功」有据可查：宿主 WKWebView 的自动播放门是
 *   Capacitor 自己关掉的（`node_modules/@capacitor/ios/…/CAPBridgeViewController.swift`
 *   的 `allowsInlineMediaPlayback = true` / `mediaTypesRequiringUserActionForPlayback = []`），
 *   本仓库没有、也不需要为此新增任何 Swift 或配置项。是否真的放行由**这一轮运行**说了算，
 *   探针只照实记下结果 —— 不预设、不伪造。
 *
 * 不改任何 Swift / 生产策略；不碰 localhost 网络；只用应用私有缓存目录里带 nonce 的
 * 两个临时片段，`finally` 删干净并复核目录。
 */
import type { FileSystemApi, SpeechClipPlayerPort, TtsEngine } from '@platform/interfaces';
import type { TtsClipFileSystem } from '@core/data/ttsManager';

/* ══════════════════════ 确定性的短 PCM WAVE ══════════════════════ */

const SAMPLE_RATE = 8_000;
const CHANNELS = 1;
const PCM_BITS = 16;
const WAVE_HEADER_BYTES = 44;
/** 时长容差：WKWebView 按帧对齐，8 kHz 单声道下误差远小于这个数。 */
const DURATION_TOLERANCE_MS = 30;

interface WaveFixture {
  readonly bytes: Uint8Array;
  /** 由采样数反算的真实时长（毫秒）。 */
  readonly durationMs: number;
  readonly sampleCount: number;
}

/**
 * 16 位单声道 PCM WAVE（`RIFF` / `fmt ` / `data`），采样值由下标整数式给出 ——
 * 同样的 `durationMs` 每次产出逐字节相同的字节，验收因此可复现。
 */
export function pcmWave(durationMs: number): WaveFixture {
  const sampleCount = Math.round((SAMPLE_RATE * durationMs) / 1000);
  const blockAlign = CHANNELS * (PCM_BITS / 8);
  const dataBytes = sampleCount * blockAlign;
  const bytes = new Uint8Array(WAVE_HEADER_BYTES + dataBytes);
  const view = new DataView(bytes.buffer);
  const tag = (offset: number, text: string): void => {
    for (let index = 0; index < text.length; index += 1) bytes[offset + index] = text.charCodeAt(index);
  };
  tag(0, 'RIFF');
  view.setUint32(4, WAVE_HEADER_BYTES - 8 + dataBytes, true);
  tag(8, 'WAVE');
  tag(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, CHANNELS, true);
  view.setUint32(24, SAMPLE_RATE, true);
  view.setUint32(28, SAMPLE_RATE * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, PCM_BITS, true);
  tag(36, 'data');
  view.setUint32(40, dataBytes, true);
  for (let index = 0; index < sampleCount; index += 1) {
    // 三角波：`((i * 61) mod 2001) - 1000` 落在 [-1000, 1000]，全程整数、不静音。
    view.setInt16(WAVE_HEADER_BYTES + index * blockAlign, ((index * 61) % 2001) - 1000, true);
  }
  return { bytes, durationMs: (sampleCount * 1000) / SAMPLE_RATE, sampleCount };
}

interface WaveHeader {
  readonly channels: number;
  readonly sampleRate: number;
  readonly bitsPerSample: number;
  readonly dataBytes: number;
}

/** 从**私有文件读回来的字节**里解头（不是复用生成器里的常量）。 */
function readWaveHeader(bytes: Uint8Array): WaveHeader | null {
  if (bytes.length < WAVE_HEADER_BYTES) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (offset: number): string =>
    String.fromCharCode(bytes[offset]!, bytes[offset + 1]!, bytes[offset + 2]!, bytes[offset + 3]!);
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE' || tag(12) !== 'fmt ' || tag(36) !== 'data') return null;
  return {
    channels: view.getUint16(22, true),
    sampleRate: view.getUint32(24, true),
    bitsPerSample: view.getUint16(34, true),
    dataBytes: view.getUint32(40, true),
  };
}

/* ══════════════════════ 应用模块的窄形状（动态读取） ══════════════════════ */

/** `platform/web/speechClipPlayer.ts` 里本探针要用的入口。 */
interface SpeechPlayerModule {
  readonly createWebSpeechClipPlayerPort?: (options: {
    readonly readClipFile?: (path: string) => Promise<Uint8Array>;
    readonly createAudio?: () => HTMLAudioElement;
    readonly objectUrls?: { createObjectURL(blob: Blob): string; revokeObjectURL(url: string): void };
  }) => SpeechClipPlayerPort;
  readonly speechClipMime?: (path: string, bytes?: Uint8Array) => 'audio/mpeg' | 'audio/wav';
}

/** `ui/reader/listeningHost.ts` 里本探针要用的入口。 */
interface ListeningHostModule {
  readonly createListeningClipFiles?: (fs: FileSystemApi) => TtsClipFileSystem;
  readonly LISTENING_CLIP_DIR?: string;
}

function assert(value: unknown, detail: string): asserts value {
  if (!value) throw new Error(detail);
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, detail: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(detail)), timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}

async function waitUntil(predicate: () => boolean, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (predicate()) return true;
    if (Date.now() >= deadline) return predicate();
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 20);
    });
  }
}

const sameBytes = (left: Uint8Array, right: Uint8Array): boolean =>
  left.length === right.length && left.every((value, index) => value === right[index]);

/**
 * 读数组长度。
 *
 * 前面的 `assert(created.length === 1, …)` 会让 TS 把 `created.length` 永久窄化成字面量
 * `1`，之后再比 `=== 2` 就会被当成「无重叠比较」而报错 —— 那是**静态**类型收窄，运行期
 * 数组照样会长。这里走一层函数把长度取成 `number`，断言因此仍然是有效的运行期检查。
 */
const lengthOf = (list: readonly string[]): number => list.length;

/**
 * 资源计时里出现了这段片段的**文件名**（= WKWebView 真的为它发出过一次请求）。
 *
 * 用文件名而不是共享的 nonce 做认领：nonce 同时挂在其它自检的目录 / 键上，拿它当判据
 * 会被无关检查误伤，也会掩盖真正的那一次请求。
 */
function resourceNamesFor(fileName: string): string[] {
  if (typeof performance === 'undefined' || typeof performance.getEntriesByType !== 'function') return [];
  return performance
    .getEntriesByType('resource')
    .map((entry) => entry.name)
    .filter((name) => name.includes(fileName));
}

/** 逻辑路径的最后一段（片段文件名）。 */
const baseName = (path: string): string => path.slice(path.lastIndexOf('/') + 1);

/* ══════════════════════ 探针 ══════════════════════ */

export interface NativeSpeechClipReport {
  /** `decode-only` 或 `playback verified`：如实记录本轮实际证到了哪一步。 */
  readonly playback: 'decode-only' | 'playback verified';
  /** 写进原生验收报告的一行摘要。 */
  readonly detail: string;
}

/** The fixture below checks Blob ownership. This separate step must use the
 * installed system voice, with no fallback to direct speech or fixture audio. */
export async function probeSystemSpeechClip(fs: FileSystemApi, tts: TtsEngine): Promise<string> {
  assert(tts.synthesizeClip && tts.cancelSynthesis, 'Native system speech renderer is not registered');
  const { createWebSpeechClipPlayerPort } = await import('@platform/web/speechClipPlayer');
  const clip = await tts.synthesizeClip('A short system speech test for seeking.', { lang: 'en-US' });
  let detail: string;
  try {
    assert(await fs.exists(clip.path), 'System speech file is missing before decode');
    const audio = new Audio();
    const player = createWebSpeechClipPlayerPort({
      createAudio: () => audio,
      readClipFile: async (path) => {
        assert(path === clip.path, 'Player did not request the rendered speech file');
        const bytes = await fs.readFile(path);
        // AVAudioFile may insert additional RIFF chunks before the PCM payload.
        assert(bytes.length > WAVE_HEADER_BYTES && String.fromCharCode(...bytes.subarray(0, 4)) === 'RIFF'
          && String.fromCharCode(...bytes.subarray(8, 12)) === 'WAVE', 'Expected a nonempty system WAV');
        return bytes;
      },
    }).create();
    try {
      const duration = await withTimeout(player.setDataSource(clip.path), 8_000, 'System WAV decode timed out');
      assert(audio.src.startsWith('blob:') && duration > 300, 'System speech has no usable private audio timeline');
      const target = Math.floor(duration / 2);
      let seeked = false;
      audio.addEventListener('seeked', () => { seeked = true; }, { once: true });
      player.seekTo(target, 'closest');
      // A currentTime assignment alone can report the target before any data is decoded.
      assert(await waitUntil(() => seeked && !audio.seeking && audio.readyState >= audio.HAVE_CURRENT_DATA
        && Math.abs(player.currentPosition() - target) <= 80, 5_000), 'WKWebView did not finish seeking system speech');
      detail = `System WAV: ${String(duration)}ms, seeked to ${String(player.currentPosition())}ms`;
    } finally {
      player.release();
    }
  } finally {
    await clip.release();
  }
  assert(!(await fs.exists(clip.path)), 'System speech file survived release');
  return `${detail}, released`;
}

/**
 * 在真实 WKWebView 里跑一遍「私有字节 → blob → 音频元数据（→ 播放）」。
 *
 * @param fs    应用真正的私有 FS（`platform.fs`，`Directory.Data`）。
 * @param nonce 唯一后缀：临时片段名与资源条目都靠它认领，互不串号。
 */
export async function probeNativeSpeechClip(
  fs: FileSystemApi,
  nonce: string,
): Promise<NativeSpeechClipReport> {
  const host = (await import('@ui/reader/listeningHost')) as unknown as ListeningHostModule;
  const players = (await import('@platform/web/speechClipPlayer')) as unknown as SpeechPlayerModule;
  const createFiles = host.createListeningClipFiles;
  const createPort = players.createWebSpeechClipPlayerPort;
  const mime = players.speechClipMime;
  assert(
    typeof createFiles === 'function',
    '听书私有片段链路已变：listeningHost 不再导出 createListeningClipFiles，验收无法继续（不本地补等价物）',
  );
  assert(
    typeof createPort === 'function',
    '听书私有片段链路已变：speechClipPlayer 不再导出 createWebSpeechClipPlayerPort，验收无法继续（不本地补等价物）',
  );
  // MIME 只是**交叉核对**（上面已经从私有字节里自己解过 WAVE 头），拿不到应用那个判定时
  // 退回到本文件自己的 RIFF 判定，并在报告里注明，不因此伪造一条「应用正在用的」结论。
  const mimeCheck: (path: string, bytes: Uint8Array) => { readonly mime: string; readonly source: string } =
    typeof mime === 'function'
      ? (path, bytes) => ({ mime: mime(path, bytes), source: 'speechClipMime' })
      : (_path, bytes) => ({ mime: readWaveHeader(bytes) === null ? 'unknown' : 'audio/wav', source: 'local RIFF check' });

  const files = createFiles(fs);
  const clipDir = host.LISTENING_CLIP_DIR ?? 'reader-speech';
  const firstWave = pcmWave(250);
  const secondWave = pcmWave(120);

  /** 真实 object URL 的原样转调 + 记账（不是假 URL）。 */
  const created: string[] = [];
  const revoked: string[] = [];
  const objectUrls = {
    createObjectURL(blob: Blob): string {
      const url = URL.createObjectURL(blob);
      created.push(url);
      return url;
    },
    revokeObjectURL(url: string): void {
      revoked.push(url);
      URL.revokeObjectURL(url);
    },
  };
  /** 私有路径的实际读取（只允许发生在这里）。 */
  const reads: string[] = [];
  const elements: HTMLAudioElement[] = [];
  const port = createPort({
    // 与 `getListeningManager()` 的装配逐字一致：私有路径 → 同一份 FS 的字节。
    readClipFile: async (path) => {
      reads.push(path);
      return fs.readFile(path);
    },
    // 默认实现就是 `() => new Audio()`，这里只是把元素留个引用以便核对 `src`。
    createAudio: () => {
      const element = new Audio();
      elements.push(element);
      return element;
    },
    objectUrls,
  });

  const first = await files.createTemp(`.${nonce}-a.wav`);
  const second = await files.createTemp(`.${nonce}-b.wav`);
  const player = port.create();
  const cleanup = async (): Promise<void> => {
    try {
      player.release();
    } catch {
      // release 自身幂等；这里只为兜底，不掩盖原始失败
    }
    for (const path of [first, second]) await files.delete(path);
  };
  let failure: unknown = null;

  try {
    /* ── 1. 真实的私有临时路径（不是 URL，且唯一） ── */
    assert(first !== second, 'clip 临时路径重复');
    assert(
      first.startsWith(`cache/${clipDir}/`) && second.startsWith(`cache/${clipDir}/`),
      `clip 临时路径不在听书私有目录：${first} / ${second}`,
    );
    assert(first.includes(nonce) && second.includes(nonce), 'clip 临时路径没有带唯一 nonce');
    for (const path of [first, second]) {
      assert(
        !/^[a-z][a-z0-9+.-]*:/i.test(path) && !path.includes('://'),
        `clip 临时路径被写成了 URL（本用例要证的正是逻辑路径）：${path}`,
      );
    }

    /* ── 2. 确定性 WAV 落进应用私有 FS，再读回来核对元数据 ── */
    await files.write(first, firstWave.bytes);
    await files.write(second, secondWave.bytes);
    assert((await files.length(first)) === firstWave.bytes.length, '私有片段字节数不符（写入不完整）');
    const stored = await fs.readFile(first);
    assert(sameBytes(stored, firstWave.bytes), '私有片段字节在落盘后发生变化');
    const header = readWaveHeader(stored);
    assert(header !== null, '私有字节不是 RIFF/WAVE 封装');
    assert(
      header.sampleRate === SAMPLE_RATE &&
        header.channels === CHANNELS &&
        header.bitsPerSample === PCM_BITS &&
        header.dataBytes === firstWave.sampleCount * CHANNELS * (PCM_BITS / 8),
      `私有字节的 WAVE 元数据不符：${header.sampleRate}Hz/${header.channels}ch/${header.bitsPerSample}bit`,
    );
    const detected = mimeCheck(first, stored);
    assert(
      detected.mime === 'audio/wav',
      `私有字节没有被认成 audio/wav：${detected.mime}（${detected.source}）`,
    );

    /* ── 3. `setDataSource` 从私有字节解出时长，且没有伪造的 localhost 资源 ── */
    const decoded = await withTimeout(
      player.setDataSource(first),
      8_000,
      'WKWebView 未能从私有字节解出音频时长（8 秒超时）',
    );
    assert(elements.length === 1, `私有片段播放器被重复创建：${elements.length}`);
    const element = elements[0]!;
    assert(
      Math.abs(decoded - firstWave.durationMs) <= DURATION_TOLERANCE_MS && decoded > 0,
      `私有字节解出的时长异常：${decoded}ms（应为约 ${firstWave.durationMs}ms）`,
    );
    assert(
      player.duration() === decoded,
      `player.duration() 与 setDataSource 返回值不一致：${player.duration()} / ${decoded}`,
    );
    assert(player.currentPosition() === 0, '刚打开就已经有播放位置');
    assert(element.src.startsWith('blob:'), `audio.src 不是私有字节生成的 blob URL：${element.src.slice(0, 40)}`);
    assert(
      !element.src.includes(first.slice(first.lastIndexOf('/') + 1)),
      'audio.src 仍是私有逻辑路径 —— 那一步会变成一次 404 请求',
    );
    assert(
      reads.length >= 1 && reads.every((path) => path === first),
      `私有片段只允许经 readClipFile 读取，且不得越界读别的路径：${reads.join(',')}`,
    );
    assert(created.length === 1, `一个片段应恰好一份租约：${lengthOf(created)}`);
    const fictitious = resourceNamesFor(baseName(first));
    assert(fictitious.length === 0, `WKWebView 为私有片段发出了网络请求：${fictitious[0] ?? ''}`);

    /* ── 4. 起播自证（拿不到媒体激活就如实降级为只解码） ── */
    let playback: NativeSpeechClipReport['playback'] = 'decode-only';
    let activation = '未尝试';
    const startFailures: Error[] = [];
    player.onError((error) => startFailures.push(error));
    try {
      await withTimeout(player.start(), 5_000, '起播在 5 秒内没有返回');
      const advanced = await waitUntil(
        () => startFailures.length > 0 || element.currentTime > 0,
        Math.min(Math.round(firstWave.durationMs), 600),
      );
      if (startFailures.length > 0) throw startFailures[0]!;
      if (advanced && element.currentTime > 0) {
        playback = 'playback verified';
        activation = '已获授权，播放头已前进';
      } else {
        // `play()` 结算了但播放头没动：WKWebView 的音频会话没被激活（后台 / 静音 / 系统
        // 抢占了会话）。这既不是本链路的失败，也**不能**记成播放成功 —— 照实写清楚。
        activation = 'play() 已结算但播放头未前进（宿主音频会话未激活）';
      }
    } catch (error) {
      // 只有「媒体激活策略拒绝」允许降级；其它起播失败是真问题，照常抛出。
      if (error instanceof Error && error.name === 'NotAllowedError') {
        activation = `NotAllowedError（${error.message || '媒体激活被拒绝'}）`;
      } else {
        throw error;
      }
    } finally {
      // 无论证到哪一步都别把声音留在后台。
      player.pause();
      player.seekTo(0, 'closest');
    }

    /* ── 5. 换片段：先回收旧租约，再建新租约；不重复、不复用 ── */
    const decodedSecond = await withTimeout(
      player.setDataSource(second),
      8_000,
      'WKWebView 未能从第二个私有片段解出音频时长（8 秒超时）',
    );
    assert(
      Math.abs(decodedSecond - secondWave.durationMs) <= DURATION_TOLERANCE_MS && decodedSecond > 0,
      `第二个私有片段的时长异常：${decodedSecond}ms（应为约 ${secondWave.durationMs}ms）`,
    );
    assert(player.duration() === decodedSecond, '换片段后 player.duration() 没有跟着换');
    assert(elements.length === 1, `换片段时新建了播放器：${elements.length}`);
    assert(lengthOf(created) === 2, `每段应恰好一份租约：${lengthOf(created)}`);
    assert(created[0] !== created[1], '换片段复用了同一份 object URL');
    assert(revoked.length === 1 && revoked[0] === created[0], '换片段时没有当场回收上一份租约');
    assert(
      reads.every((path) => path === first || path === second),
      `私有片段只允许经 readClipFile 读取：${reads.join(',')}`,
    );
    assert(resourceNamesFor(baseName(second)).length === 0, 'WKWebView 又为第二个私有片段发出了网络请求');

    /* ── 6. 释放：当前租约恰好回收一次，重复释放不再 revoke ── */
    player.release();
    player.release();
    assert(lengthOf(revoked) === 2, `释放后应有两份租约被回收：${lengthOf(revoked)}`);
    assert(revoked[0] === created[0] && revoked[1] === created[1], '回收的不是本播放器创建的 URL');
    assert(new Set(revoked).size === revoked.length, '同一份 object URL 被重复回收');
    // 释放之后必须**明确拒绝**（不是挂住、更不是重新打开）。
    await withTimeout(
      player.setDataSource(first).then(
        () => {
          throw new Error('释放后仍能重新打开私有片段（生命周期没有关上）');
        },
        (error: unknown) => {
          assert(error instanceof Error, `释放后的拒绝不是 Error：${String(error)}`);
        },
      ),
      2_000,
      '释放后 setDataSource 没有结算',
    );
    assert(
      lengthOf(created) === 2 && reads.every((path) => path === first || path === second),
      '释放后仍读了私有片段',
    );

    return {
      playback,
      detail:
        `${playback} · ${String(Math.round(decoded))}/${String(Math.round(decodedSecond))}ms 解自私有字节` +
        ` · ${String(lengthOf(created))} 份 blob 租约全部回收 · 无伪造网络资源 · 媒体激活：${activation}`,
    };
  } catch (error) {
    failure = error;
    throw error;
  } finally {
    await cleanup();
    // 只有本轮本来就成功时才用清理结果覆盖结论，免得诊断信息被清理断言盖掉。
    if (failure === null) {
      for (const path of [first, second]) {
        assert(!(await fs.exists(path)), `临时私有片段未被删除：${path}`);
      }
      const listing = await fs.list(`cache/${clipDir}`).catch(() => [] as string[]);
      assert(
        !listing.some((entry) => entry.includes(nonce)),
        `私有片段目录仍有本轮残留：${listing.filter((entry) => entry.includes(nonce)).join(',')}`,
      );
    }
  }
}
