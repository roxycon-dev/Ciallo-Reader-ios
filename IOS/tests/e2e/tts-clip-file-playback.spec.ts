/**
 * tts-clip-file-playback.spec.ts —— 合成语音**片段文件 → 真实播放**的端到端证据。
 *
 * 要证的那条 bug
 * ──────────────
 * `listeningHost` 的 `createListeningClipFiles()` 把合成产物写成 **app 私有逻辑路径**
 * `cache/reader-speech/clip-…mp3`（Kotlin `TtsManager.kt:65`
 * `File(app.cacheDir, "reader-speech")` 的等价物），而 `HTMLAudioElement` 只认 URL。
 * 旧装配把那个逻辑路径原样塞进 `audio.src`，WebView 便按相对地址去请求
 * `<origin>/cache/reader-speech/clip-…mp3` —— 一个根本不存在的 HTTP 资源：
 * ① 白跑一次网络请求；② 真正的合成音频永远播不出来（`currentTime` 恒为 0）。
 *
 * 现在的装配（本文件只观察，不改）：播放器拿到**与 `files` 同一个 FS 实例**的
 * `readClipFile`，把字节读回来做成 object URL 再交给 `audio.src`。
 *
 * 这份用例怎么测
 * ──────────────
 *   · 真实 Reader UI：导书 → 阅读器 → 听书面板 → 语音来源选「自定义语音」→
 *     填接口地址 → 按面板播放键（不碰任何内部 API，全部走产品按钮）。
 *   · 真实合成请求拦截：`page.route` 拦下发往自定义语音端点的 POST，返回**确定性的
 *     合法 MP3 字节**（本文件内以 MPEG-1 Layer III 帧头逐帧派生，无外部音频素材）。
 *   · 真实 app 文件适配器：走 `getPlatform().fs`（web 宿主 = `MemoryFileSystem`），
 *     由产品自己的 `createListeningClipFiles` / `createListeningPlayers` 读写。
 *   · 真实 `HTMLAudioElement`：播放器端口就是 `createWebSpeechClipPlayerPort`。
 *   · 真实起播链路：面板播放 → `TtsManager.play()` → `foreground.start(session)` →
 *     宿主回调 `serviceStarted(id)` → `startWhenReady()` → `speak()` → 合成 → FS → 播放。
 *     本用例**不**注入 ack、**不**替换 `audio.src`、不改任何 app 源码。
 *
 * 宿主能力差异（先测、再据实分流）
 * ──────────────────────────────
 * 第 1 例在同一页面里，用**同一份字节**分别从 http、`blob:`、`data:` 三种来源喂给
 * `HTMLAudioElement`，实测宿主到底能解哪一种：
 *   · 本机 Windows 版 Playwright WebKit（2359）：`canPlayType('audio/mpeg')` 报
 *     `probably`，http 资源能解码并推进 `currentTime`，但 `blob:` / `data:` 一律
 *     `MediaError.code === 4`（SRC_NOT_SUPPORTED）—— 这个构建的媒体栈**没有** blob/data
 *     加载器，不是缺 MP3 编解码。
 *   · 本机 Playwright Chromium（1248）：三种来源全部解码，`currentTime` 真实推进。
 *
 * 第 2 例只在宿主**能解 blob 媒体**时跑完整正例（Chromium 就是这条）；宿主明确解不了
 * （Windows WebKit）时**如实 skip 并写明原因** —— 不伪造、不 expected-fail、不装桥绕过。
 * 真机 / 现代 Safari 的 WKWebView 支持 blob 媒体，其断言与 Chromium 这条一致。
 *
 * 断言（正例）
 * ────────────
 *   ① `audio.src` 是 `blob:`，且**不含** app 私有逻辑路径（`cache/reader-speech/…`）。
 *   ② 解析出的时长 ≈ 12 帧 ≈ 313 ms（说明解的是**合成的这份字节**）。
 *   ③ 播放真推进：`currentTime > 0`（旧实现恒 0）。
 *   ④ 自然播完：`ended`（`TtsManager` 的 `onCompletion` 靠它推进下一段）。
 *   ⑤ 第二段接上：再次合成、另一个播放器、进度文案 `2 / N 段`。
 *   ⑥ 网络里**从不**出现 `reader-speech` / `cache/….mp3`（旧 bug 的那次假请求）。
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { readFileSync } from 'node:fs';

import { expect, test, type Locator, type Page } from '@playwright/test';

/* ══════════════ 确定性 MP3 ══════════════ */

/**
 * MPEG-1 Layer III / 44.1 kHz / 128 kbps / stereo / 无 CRC。
 *
 * 每帧 1152 个采样 ⇒ `1152 / 44100 ≈ 26.122 ms`；帧长 = `floor(144 * 128000 / 44100)`
 * = 417 字节，`padding` 位为 1 时 418 字节。帧体填 0 是**合法**的静音主数据
 * （位储层为空、无 CRC），浏览器能解析出正确时长并播到 `ended`。
 * 12 帧 ≈ 313 ms —— 短到 e2e 等得起，又长到能观察到真实的 `currentTime` 推进。
 */
function deterministicMp3Bytes(frames = 12): Buffer {
  const parts: Buffer[] = [];
  for (let index = 0; index < frames; index += 1) {
    const padding = index % 3 === 0 ? 1 : 0;
    const length = Math.floor((144 * 128_000) / 44_100) + padding;
    const frame = Buffer.alloc(length, 0);
    frame[0] = 0xff; // 帧同步
    frame[1] = 0xfb; // MPEG-1 / Layer III / 无 CRC
    frame[2] = 0x90 | (padding << 1); // 128 kbps / 44.1 kHz / 不填充
    frame[3] = 0x64; // 立体声 / 无版权 / 无原始标记 / 无强调
    parts.push(frame);
  }
  return Buffer.concat(parts);
}

const CLIP_BYTES = deterministicMp3Bytes();
/** `12 * 1152 / 44100`，媒体元素报出的时长应与之一致（±1 帧）。 */
const CLIP_SECONDS = (12 * 1152) / 44_100;

/* ══════════════ 本机字节服务（只监听 127.0.0.1） ══════════════ */

/** 能力探针要一条「和合成字节完全相同的 http 资源」，因此起一个只服务这 4 KB 的本地服务。 */
async function startByteServer(): Promise<{ readonly origin: string; close(): Promise<void> }> {
  const server = createServer((request: IncomingMessage, response: ServerResponse) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    if (url.pathname !== '/probe.mp3') {
      response.writeHead(404);
      response.end();
      return;
    }
    const headers = {
      'Content-Type': 'audio/mpeg',
      'Accept-Ranges': 'bytes',
      'Access-Control-Allow-Origin': '*',
    };
    const range = request.headers.range;
    if (range !== undefined) {
      // 媒体元素会先发 `bytes=0-…`：不支持 Range 的响应在部分宿主上会直接变成 code 4。
      const match = /bytes=(\d+)-(\d*)/.exec(range);
      const start = match === null ? 0 : Number(match[1]);
      const last =
        match === null || match[2] === ''
          ? CLIP_BYTES.length - 1
          : Math.min(Number(match[2]), CLIP_BYTES.length - 1);
      const chunk = CLIP_BYTES.subarray(start, last + 1);
      response.writeHead(206, {
        ...headers,
        'Content-Length': String(chunk.length),
        'Content-Range': `bytes ${String(start)}-${String(last)}/${String(CLIP_BYTES.length)}`,
      });
      response.end(chunk);
      return;
    }
    response.writeHead(200, { ...headers, 'Content-Length': String(CLIP_BYTES.length) });
    response.end(CLIP_BYTES);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  return {
    origin: `http://127.0.0.1:${String(port)}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error === undefined ? resolve() : reject(error)));
      }),
  };
}

/* ══════════════ 页面内观察器 ══════════════ */

interface AudioRecord {
  /** `loadstart` 时元素的 `currentSrc`（= 播放器实际交给解码器的地址）。 */
  src: string;
  readonly events: string[];
  duration: number;
  maxTime: number;
}

interface Probe {
  /** 播放器建出的 object URL（`createObjectURL` 的原始返回值 + Blob 元数据）。 */
  readonly blobs: Array<{ readonly type: string; readonly size: number; readonly url: string }>;
  readonly audio: AudioRecord[];
}

/**
 * 只**观察**的探针：`window.Audio` 换成「造原生元素 + 记事件」的薄包装，
 * `createObjectURL` 只记下返回值。不产生字节、不改 `src`、不替换 `play()` 的语义
 * （`Wrapped.prototype = NativeAudio.prototype`，`instanceof` 与事件行为不变）。
 */
const PROBE_SCRIPT = (): void => {
  const probe: Probe = { blobs: [], audio: [] };
  (window as unknown as { __ttsProbe: Probe }).__ttsProbe = probe;

  const nativeCreate = URL.createObjectURL.bind(URL);
  URL.createObjectURL = (blob: Blob): string => {
    const url = nativeCreate(blob);
    probe.blobs.push({ type: blob.type, size: blob.size, url });
    return url;
  };

  const NativeAudio = window.Audio;
  const Wrapped = function (this: unknown, ...args: ConstructorParameters<typeof Audio>): HTMLAudioElement {
    const element = new NativeAudio(...args);
    const record: AudioRecord = { src: '', events: [], duration: 0, maxTime: 0 };
    probe.audio.push(record);
    const note = (event: string): void => {
      record.events.push(event);
    };
    element.addEventListener('loadstart', () => {
      record.src = element.currentSrc === '' ? element.src : element.currentSrc;
      note('loadstart');
    });
    element.addEventListener('loadedmetadata', () => {
      record.duration = Number.isFinite(element.duration) ? element.duration : 0;
      note('loadedmetadata');
    });
    element.addEventListener('timeupdate', () => {
      record.maxTime = Math.max(record.maxTime, element.currentTime);
    });
    element.addEventListener('ended', () => {
      record.maxTime = Math.max(record.maxTime, element.currentTime);
      note('ended');
    });
    element.addEventListener('error', () => {
      note(`error:${String(element.error?.code ?? '?')}`);
    });
    const play = element.play.bind(element);
    element.play = (): Promise<void> => {
      note('play');
      return play();
    };
    return element;
  } as unknown as typeof Audio;
  Wrapped.prototype = NativeAudio.prototype;
  window.Audio = Wrapped;
};

/* ══════════════ 真实产品路径 ══════════════ */

/** 与 `tests/e2e/reader-listening-highlight.spec.ts` 同一份离线正文快照（长到能切多段）。 */
const FIXTURE = readFileSync(new URL('../fixtures/xbookcn/chapter.html', import.meta.url));
const BOOK_NAME = '语音片段播放验收';
const FIRST_BODY = '陆思羡眉头一挑';

/** 无实网：除本机之外的 http(s) 一律 abort。 */
async function denyExternalNetwork(page: Page): Promise<void> {
  await page.route(
    (url) =>
      (url.protocol === 'http:' || url.protocol === 'https:') &&
      url.hostname !== 'localhost' &&
      url.hostname !== '127.0.0.1',
    (route) => route.abort(),
  );
}

async function enterApp(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.getByTestId('onboarding_screen')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('onboarding_skip_button').click();
  await expect(page.locator('.main-shell')).toBeVisible({ timeout: 15_000 });
}

async function importFixture(page: Page): Promise<void> {
  const chooser = page.waitForEvent('filechooser');
  await page.getByTestId('empty_bookshelf_import_button').click();
  await (await chooser).setFiles({ name: `${BOOK_NAME}.html`, mimeType: 'text/html', buffer: FIXTURE });
  await page.getByRole('button', { name: '继续阅读', exact: true }).click();
  await expect(page.locator('.rd-stage')).toContainText(FIRST_BODY, { timeout: 30_000 });
}

/** 打开听书面板。 */
async function openListeningPanel(page: Page): Promise<Locator> {
  if (!(await page.getByRole('button', { name: '听书', exact: true }).isVisible())) {
    await page.locator('.rd-stage').tap();
  }
  await page.getByRole('button', { name: '听书', exact: true }).click();
  const panel = page.getByTestId('reader-listening-panel');
  await expect(panel).toBeVisible({ timeout: 10_000 });
  return panel;
}

/**
 * 面板里把语音来源切成「自定义语音」并填好接口地址（全部产品按钮 / 受控输入）。
 *
 * 用**本页 origin**：`customVoiceServiceValid` 允许 `127.0.0.1` / `localhost` 明文
 * 且 token 为空，同时同源请求一定会被 `page.route` 拦下，不会真的发出去。
 */
async function configureCustomVoice(panel: Locator, endpoint: string): Promise<void> {
  await panel.getByRole('button', { name: '播放设置' }).click();
  await panel.getByRole('button', { name: '自定义语音', exact: true }).click();
  await panel.getByRole('button', { name: '配置自定义语音', exact: true }).click();
  await panel.locator('input[type="url"]').fill(endpoint);
  await panel.locator('.rlp-custom input[type="text"]').first().fill('tts-1');
  await panel.locator('.rlp-custom input[type="text"]').last().fill('alloy');
  const save = panel.getByRole('button', { name: '保存', exact: true });
  await expect(save).toBeEnabled();
  await save.click();
  await expect(panel.locator('.rlp-custom')).toBeHidden();
}

/* ══════════════ 第 1 例：先测宿主能力 ══════════════ */

/**
 * 结果在用例之间传递：第 2 例据此决定跑正例还是如实 skip。
 * `serial` 保证顺序；`null` 表示第 1 例没跑成（第 2 例会直接判失败，不会静默跳过）。
 */
let blobMediaWorks: boolean | null = null;

test.describe.configure({ mode: 'serial' });

test('host decode capability: identical MP3 bytes over http vs blob: vs data:', async ({ page }) => {
  test.setTimeout(60_000);
  const server = await startByteServer();
  try {
    await denyExternalNetwork(page);
    await page.goto('/');
    await expect(page.locator('#root')).not.toBeEmpty();

    const result = await page.evaluate(async (origin: string) => {
      const probe = async (
        src: string,
      ): Promise<{ duration?: number; code?: number; currentTime?: number; playError?: string }> => {
        const audio = new Audio();
        audio.preload = 'auto';
        audio.src = src;
        const settled = await new Promise<{ duration?: number; code?: number }>((resolve) => {
          const timer = setTimeout(() => {
            resolve({ code: -1 });
          }, 8_000);
          audio.addEventListener('loadedmetadata', () => {
            clearTimeout(timer);
            resolve({ duration: audio.duration });
          });
          audio.addEventListener('error', () => {
            clearTimeout(timer);
            resolve({ code: audio.error?.code ?? -2 });
          });
          audio.load();
        });
        if (settled.duration === undefined) return settled;
        try {
          // 静音起播绕开自动播放策略；再等真实时钟推进（不是「play() 返回了」就算）。
          audio.muted = true;
          await audio.play();
          const deadline = Date.now() + 4_000;
          while (audio.currentTime <= 0 && !audio.ended && Date.now() < deadline) {
            await new Promise((resolve) => setTimeout(resolve, 50));
          }
          const currentTime = audio.currentTime;
          audio.pause();
          return { ...settled, currentTime };
        } catch (error) {
          return { ...settled, code: -3, playError: String(error) };
        }
      };

      const advertised = new Audio().canPlayType('audio/mpeg');
      const http = await fetch(`${origin}/probe.mp3`).then((response) => response.arrayBuffer());
      let binary = '';
      for (const byte of new Uint8Array(http)) binary += String.fromCharCode(byte);
      const blobUrl = URL.createObjectURL(new Blob([http], { type: 'audio/mpeg' }));
      const dataUrl = `data:audio/mpeg;base64,${btoa(binary)}`;
      return {
        advertised,
        http: await probe(`${origin}/probe.mp3`),
        blob: await probe(blobUrl),
        data: await probe(dataUrl),
      };
    }, server.origin);

    // 宿主确实**宣称**支持 MP3（所以「播不出来」不能用「没有 MP3 编解码」搪塞）。
    expect(result.advertised).not.toBe('');
    // 同一份字节走 http 资源正常解码并真实推进 —— 编解码链路本身没问题。
    expect(result.http.duration ?? 0).toBeGreaterThan(CLIP_SECONDS - 0.05);
    expect(result.http.currentTime ?? 0).toBeGreaterThan(0);

    blobMediaWorks = (result.blob.duration ?? 0) > 0;
    if (!blobMediaWorks) {
      // 失败码必须是 SRC_NOT_SUPPORTED(4)：这是「媒体来源不可用」，不是解码错误(3)。
      expect(result.blob.code).toBe(4);
      expect(result.data.code).toBe(4);
    }
    test.info().annotations.push({
      type: 'host-media-capability',
      description:
        `canPlayType(audio/mpeg)=${result.advertised}; blob=${JSON.stringify(result.blob)}; ` +
        `data=${JSON.stringify(result.data)}; http=${JSON.stringify(result.http)}`,
    });
  } finally {
    await server.close();
  }
});

/* ══════════════ 第 2 例：真实播放 ══════════════ */

test('synthesized clip file plays in a real HTMLAudioElement and the next clip begins on natural completion', async ({
  page,
  browserName,
}) => {
  test.setTimeout(150_000);
  expect(blobMediaWorks, 'capability 用例必须先跑（serial）').not.toBeNull();

  if (blobMediaWorks !== true) {
    test.info().annotations.push({
      type: 'host-blob-media-unavailable',
      description:
        `${browserName}（project=${test.info().project.name}）：capability 用例已证明同字节 http 可解码、` +
        'blob:/data: 均返回 MediaError 4（SRC_NOT_SUPPORTED），即该宿主媒体栈不支持 blob/data 来源。' +
        '产品播放器装配只产出 blob: URL，因此本宿主的播放推进无法被真实观察到。' +
        '真实 WKWebView / 现代 Safari 支持 blob 媒体；Chromium 路径完整跑这条正例。' +
        '这不是产品缺陷，也不做替代性断言。',
    });
    test.skip(true, '本机该浏览器不支持 blob: 媒体解码（见 capability 用例），播放推进无法真实观察');
  }

  const requests: string[] = [];
  page.on('request', (request) => requests.push(request.url()));
  page.on('pageerror', (error) => console.error('[tts-clip]', error));

  // 探针必须在任何应用脚本之前装好（只观察，不改装配）。
  await page.addInitScript(PROBE_SCRIPT);
  await denyExternalNetwork(page);

  // 真实「自定义语音」端点：拦截在产品实际发 POST 的那个 URL 上。
  let synthesisCalls = 0;
  await page.route('**/v1/audio/speech', async (route) => {
    synthesisCalls += 1;
    await route.fulfill({ status: 200, contentType: 'audio/mpeg', body: CLIP_BYTES });
  });

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await enterApp(page);
  await importFixture(page);

  const panel = await openListeningPanel(page);
  const origin = new URL(page.url()).origin;
  await configureCustomVoice(panel, `${origin}/v1/audio/speech`);

  // ── 起播（产品按钮） ──
  await panel.locator('.rlp__play').click();

  // 起播链路：play() → foreground.start → serviceStarted → startWhenReady → speak()。
  // 卡住时把**卡在哪一环**写清楚，而不是用一句干等超时的默认文案含糊过去。
  const synthesized = await expect
    .poll(() => synthesisCalls, { timeout: 15_000, intervals: [200] })
    .toBeGreaterThanOrEqual(1)
    .then(() => true)
    .catch(() => false);
  if (!synthesized) {
    const status = (await panel.locator('.rlp__status').innerText()).trim();
    throw new Error(
      `听书起播没有触发合成请求：面板状态停在「${status}」。` +
        '说明 `TtsManager.play()` → `foreground.start(session)` → `serviceStarted(id)` → ' +
        '`startWhenReady()` 这条链路没有走通（`playing` 不变 true，`speak()` 不发请求）。',
    );
  }

  const probe = async (): Promise<Probe> =>
    page.evaluate(() => (window as unknown as { __ttsProbe: Probe }).__ttsProbe);

  // ① 播放器拿到的是 **URL**，不是 app 私有逻辑路径。
  await expect.poll(async () => (await probe()).audio.length, { timeout: 30_000 }).toBeGreaterThanOrEqual(1);
  const firstAudio = (await probe()).audio[0];
  expect(firstAudio).toBeDefined();
  expect(firstAudio?.src).not.toBe('');
  expect(firstAudio?.src).toMatch(/^blob:/);
  expect(firstAudio?.src).not.toContain('reader-speech');
  expect(firstAudio?.src).not.toContain('cache/');

  // ② 解析出的时长 ≈ 12 帧（说明解的是**合成的那份字节**，不是随便一段音频）。
  await expect
    .poll(async () => (await probe()).audio[0]?.duration ?? 0, { timeout: 30_000 })
    .toBeGreaterThan(CLIP_SECONDS - 0.05);

  // ③ 真实播放推进：`currentTime > 0`。旧实现永远停在 0（src 是 404 逻辑路径）。
  await expect
    .poll(async () => (await probe()).audio[0]?.maxTime ?? 0, { timeout: 30_000 })
    .toBeGreaterThan(0);

  // ④ 自然播完：`ended` 是 `TtsManager.onCompletion → advance()` 的唯一入口。
  await expect
    .poll(async () => (await probe()).audio[0]?.events.includes('ended') ?? false, { timeout: 30_000 })
    .toBe(true);
  expect((await probe()).audio[0]?.events).toContain('loadedmetadata');

  // ⑤ 第二段接上：自然播完后重新合成（第 2 次 POST）并起播**另一个**播放器。
  await expect.poll(() => synthesisCalls, { timeout: 30_000 }).toBeGreaterThanOrEqual(2);
  await expect.poll(async () => (await probe()).audio.length, { timeout: 30_000 }).toBeGreaterThanOrEqual(2);
  await expect
    .poll(async () => (await probe()).audio[1]?.maxTime ?? 0, { timeout: 30_000 })
    .toBeGreaterThan(0);
  const secondAudio = (await probe()).audio[1];
  expect(secondAudio?.src).not.toBe(firstAudio?.src);
  expect(secondAudio?.src).toMatch(/^blob:/);
  expect(secondAudio?.events).toContain('loadedmetadata');

  // 面板进度确实越过第 1 段（与播放器推进同源，不是各自为政）。
  // 不能钉死「2 / N」：每段只有 313 ms，断言期间进度会继续往后走，钉死秒数就是碰运气。
  await expect
    .poll(
      async () => {
        const text = (await panel.locator('.rlp__progress-text').innerText()).trim();
        const match = /^(\d+)\s*\/\s*(\d+)\s*段$/.exec(text);
        return match === null ? 0 : Number(match[1]);
      },
      { timeout: 15_000 },
    )
    .toBeGreaterThanOrEqual(2);

  // ⑥ 字节一致性（只记原始大小，不重算编码）：每段 Blob 都与合成的 MP3 等长。
  const audioBlobs = (await probe()).blobs.filter((blob) => blob.type.startsWith('audio/'));
  expect(audioBlobs.length).toBeGreaterThanOrEqual(2);
  expect(audioBlobs.every((blob) => blob.size === CLIP_BYTES.length)).toBe(true);
  expect(audioBlobs.every((blob) => blob.url.startsWith('blob:'))).toBe(true);

  // ⑦ 旧的假请求从未出现：网络里不存在 `cache/reader-speech/…` 这类相对资源。
  expect(requests.filter((url) => url.includes('reader-speech'))).toEqual([]);
  const clipLike = requests.filter((url) => /\/cache\/[^?]*\.(mp3|wav)(\?|$)/.test(url));
  expect(clipLike).toEqual([]);

  // 清理：停止听书（别把播放态留给后续用例 / 关闭的浏览器）。
  await panel
    .getByRole('button', { name: '停止听书', exact: true })
    .click()
    .catch(() => undefined);
});
