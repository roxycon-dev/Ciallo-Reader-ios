import { spawn, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';
import path from 'node:path';

import { expect, test, type Page } from '@playwright/test';

/**
 * 真实 WebKit 里的「app 私有合成片段 → object URL」验收（opt-in）。
 *
 * 为什么值得单独一条：单元测试里的 `Audio` / `URL` / FS 全是假的，能证明**逻辑**，
 * 但证不了「真实 `URL.createObjectURL` 的 blob 在 WebKit 里能不能被 `audio.src` 接受」、
 * 也证不了「WKWebView 会不会为 app 私有路径真发一次网络请求」。这里用**真实适配器**
 * （`createWebMockPlatform().fs` + 真实的 `createListeningClipFiles` /
 * `createWebSpeechClipPlayerPort`）跑一遍。
 *
 * 唯一不是生产的部分：`#run()` 由本测试调用（生产里是 `TtsManager.playClip`）。
 *
 * 独享端口：`webServer` 那条预览服务跑的是 `dist/`，而夹具页要 Vite 现场编译
 * `src/**` 的 TS，所以这里自己起一个 **on a unique port** 的 dev server，
 * 不碰 4173/5173，也不与其它 spec 抢。
 *
 * 关于解码：本机 WebKit（Windows 版 Playwright）**无法加载任何 `blob:` 子资源**
 * （连 `<img src=blob:…>` 都 error，而同一份字节走 `data:` 能正常解码），
 * 因此这条用例把「时长解码」作为**能力门**：能解码就断言真实时长，
 * 不能解码就只断言其余全部不变量并如实记录 —— 不伪造、也不静默跳过。
 */
const FIXTURE = 'tests/e2e/fixtures/speech-clip.html';

/** 从 OS 拿一个当前空闲的端口（避免与 webServer 的 4173 / dev 的 5173 抢）。 */
async function freePort(): Promise<number> {
  return await new Promise<number>((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (address === null || typeof address === 'string') {
        server.close();
        reject(new Error('拿不到空闲端口'));
        return;
      }
      const { port } = address;
      server.close(() => {
        resolve(port);
      });
    });
  });
}

async function waitForServer(url: string, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {
      // 还没起来
    }
    if (Date.now() > deadline) throw new Error(`dev server 在 ${String(timeoutMs)}ms 内没有就绪：${url}`);
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 150);
    });
  }
}

/** 确定性 16 位单声道 PCM WAVE（与应用探针 `pcmWave` 同一份算法，字节可复现）。 */
function pcmWave(durationMs: number): number[] {
  const sampleRate = 8_000;
  const channels = 1;
  const bits = 16;
  const header = 44;
  const sampleCount = Math.round((sampleRate * durationMs) / 1000);
  const blockAlign = channels * (bits / 8);
  const dataBytes = sampleCount * blockAlign;
  const bytes = new Uint8Array(header + dataBytes);
  const view = new DataView(bytes.buffer);
  const tag = (offset: number, text: string): void => {
    for (let index = 0; index < text.length; index += 1) bytes[offset + index] = text.charCodeAt(index);
  };
  tag(0, 'RIFF');
  view.setUint32(4, header - 8 + dataBytes, true);
  tag(8, 'WAVE');
  tag(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bits, true);
  tag(36, 'data');
  view.setUint32(40, dataBytes, true);
  for (let index = 0; index < sampleCount; index += 1) {
    view.setInt16(header + index * blockAlign, ((index * 61) % 2001) - 1000, true);
  }
  return [...bytes];
}

interface ClipReport {
  readonly path: string;
  readonly lengthOk: boolean;
  readonly durationMs: number;
  readonly mime: string;
  readonly supportsPreloading: boolean;
  readonly created: readonly { readonly url: string; readonly type: string; readonly size: number }[];
  readonly revoked: readonly string[];
  readonly afterRelease: number;
  readonly srcIsBlob: boolean;
  readonly srcMentionsPath: boolean;
  readonly blobBytesMatch: boolean;
  /** 回收之后同一个 URL 已读不到（证明 revoke 真生效，不是只记账）。 */
  readonly readableAfterRelease: boolean;
  /** `setDataSource` 的失败文案（成功时为 `null`）。 */
  readonly failure: string | null;
  /** 把私有路径直接给 `audio.src` 的结果（对照组；`direct` 元素只碰这条虚构路径）。 */
  readonly directPathOutcome: string;
  /** 对照组用的**虚构**逻辑路径（与 `path`/`nonce` 不相交，且从未写进 FS）。 */
  readonly controlPath: string;
  readonly controlNonce: string;
  /** 对照组路径的 FS 长度：0 证明它从未落盘 = 确实虚构。 */
  readonly controlPathLength: number;
  /** 宿主内能观察到的请求（资源计时 + PerformanceObserver）；`none` = 宿主不提供。 */
  readonly observationMode: 'observer' | 'timing-buffer' | 'none';
  /** 静置累计耗时（让迟到请求落账）。 */
  readonly settleMs: number;
  /** 做对照实验之前宿主里全部资源名（原始快照）。 */
  readonly resourcesBeforeControl: readonly string[];
  /** app 私有路径在「适配器完成 + 静置」之后的请求（必须为空）。 */
  readonly appPathRequestsBeforeControl: readonly string[];
  readonly appPathRequestsAfterRelease: readonly string[];
  /** 到负控结束为止 app 私有路径的全部请求（必须为空）。 */
  readonly appPathRequestsAtEnd: readonly string[];
  /** 对照组虚构路径自己的请求（宿主支持时非空 = 负控真的发了一次请求）。 */
  readonly controlPathRequests: readonly string[];
}
test.describe('真实 WebKit：app 私有片段 → object URL', () => {
  let server: ChildProcess | null = null;

  test.beforeAll(async () => {
    const root = path.resolve(import.meta.dirname, '..', '..');
    const port = await freePort();
    // `stdio: 'inherit'`：受限宿主里 pipe 会被拒，而且这里也只需要把 vite 的日志透出来。
    server = spawn(
      process.execPath,
      [
        path.join(root, 'node_modules', 'vite', 'bin', 'vite.js'),
        '--port',
        String(port),
        '--strictPort',
        '--host',
        '127.0.0.1',
      ],
      { cwd: root, stdio: 'inherit', env: { ...process.env, BROWSER: 'none' } },
    );
    (server as ChildProcess & { __port?: number }).__port = port;
    await waitForServer(`http://127.0.0.1:${String(port)}/${FIXTURE}`, 90_000);
  });

  test.afterAll(async () => {
    const child = server;
    server = null;
    if (child !== null && !child.killed) {
      child.kill();
      // Windows 上 `kill()` 只结束外层进程，等它真的退出再继续
      await new Promise<void>((resolve) => {
        child.once('exit', () => {
          resolve();
        });
        setTimeout(resolve, 3_000);
      });
    }
  });

  test('字节经真实 FS → 真实 Blob URL → 真实 Audio，且不产生网络请求', async ({ page }) => {
    const port = (server as (ChildProcess & { __port?: number }) | null)?.__port;
    expect(port).toBeTruthy();

    const clipDir = 'reader-speech';
    const wave = pcmWave(250);
    // 非 UTF-8 路径不能带非 ASCII —— 这里刻意用唯一后缀做「只属于本轮」的标记
    const nonce = `e2e-${String(Date.now())}`;

    await page.goto(`http://127.0.0.1:${String(port)}/${FIXTURE}`);
    await page.waitForFunction(() => window.__speechClip !== undefined);

    // ── 请求捕获必须在**任何动作之前**装好。这里的判据与宿主无关
    //    （`page.on('request')` 看得见 WebKit 的 media 请求，而 resource timing 不一定），
    //    且记录的是每一次请求的**完整 URL**：谁发的、发往哪条路径不会串味。
    const requests: { readonly url: string; readonly kind: string }[] = [];
    page.on('request', (request) => {
      requests.push({ url: request.url(), kind: request.resourceType() });
    });
    /** 某条逻辑路径在已捕获请求里的出现（用路径后缀匹配，避免 baseURL 差异）。 */
    const hitsFor = (logicalPath: string): string[] => {
      const needle = logicalPath.replace(/^cache\//, '/cache/');
      return requests.map((entry) => entry.url).filter((url) => url.includes(needle));
    };

    const report = (await page.evaluate(
      ([bytes, suffix]) =>
        (
          window as unknown as {
            __speechClip: { run(input: { bytes: number[]; nonce: string }): Promise<ClipReport> };
          }
        ).__speechClip.run({ bytes: bytes as number[], nonce: suffix as string }),
      [wave, nonce] as const,
    )) as ClipReport;

    // ① 私有逻辑路径（不是 URL），且落在听书目录里
    expect(report.path.startsWith(`cache/${clipDir}/clip-`)).toBe(true);
    expect(report.path).not.toMatch(/^[a-z][a-z0-9+.-]*:/i);
    expect(report.lengthOk).toBe(true);

    // ② 真实 Blob URL：类型按字节判定为 audio/wav，大小与写入一致
    expect(report.mime).toBe('audio/wav');
    expect(report.created.length).toBe(1);
    expect(report.created[0]?.url.startsWith('blob:')).toBe(true);
    expect(report.created[0]?.type).toBe('audio/wav');
    expect(report.created[0]?.size).toBe(wave.length);

    // ③ audio.src 是 blob URL，**不是**那条私有路径
    expect(report.srcIsBlob).toBe(true);
    expect(report.srcMentionsPath).toBe(false);

    // ④ blob 里的字节与写入的字节逐字节相等（真实 FS readFile → 真实 Blob）
    expect(report.blobBytesMatch).toBe(true);

    // ⑤ 租约：每段恰好一份；release 幂等（第二次不再 revoke）
    expect(report.revoked).toEqual([report.created[0]?.url]);

    // ⑥ 回收是真生效的：同一个 URL 在 release 之后读不到了
    expect(report.readableAfterRelease).toBe(false);

    // ⑥ app 私有路径**全程**没有发出 HTTP 请求（修之前的症状：一次 404）。
    //    主判据是宿主的请求事件（与渲染引擎无关），按**完整路径**匹配，
    //    所以「适配器完成之后迟到的请求」也会被算在 app 路径这一桶里，不会被
    //    负控的请求掩盖。夹具内的时间线只作佐证（media 请求不一定进 resource timing）。
    expect(
      hitsFor(report.path),
      `app 私有路径被请求了：${hitsFor(report.path).join(', ')}`,
    ).toEqual([]);
    expect(report.appPathRequestsBeforeControl, '适配器完成后仍为私有路径发了请求').toEqual([]);
    expect(report.appPathRequestsAfterRelease, 'release 之后仍为私有路径发了请求').toEqual([]);
    expect(report.appPathRequestsAtEnd, '负控期间 app 私有路径被请求了').toEqual([]);

    // ⑥b 负控是「不相交」的：路径不同、nonce 不互相包含、且从未落盘（= 确实虚构）。
    expect(report.controlPath).not.toBe(report.path);
    expect(report.controlPath.includes(nonce)).toBe(false);
    expect(report.path.includes(report.controlNonce)).toBe(false);
    expect(report.controlPath.startsWith(`cache/${clipDir}/clip-`)).toBe(true);
    expect(report.controlPathLength, '负控路径不该真的存在于 FS 里').toBe(0);

    // ⑥c 观测通道自检：发一条**测试自己**造的请求，确认 `page.on('request')` 真的在记。
    //     通道没通就不假装「没观察到请求」= 没发过请求；此时下面的断言退化为「不作证」。
    const probeUrl = `/__e2e-capture-probe-${String(Date.now())}.txt`;
    await page.evaluate((url) => fetch(url).catch(() => null), probeUrl);
    const captureProven = requests.some((entry) => entry.url.includes(probeUrl));

    // ⑥d 负控的请求若被观察到，必须是**显式阴性**：它落在负控路径上（而非 app 路径），
    //     且没有播出来。通道已证明可用时，要求这条请求确实被记到 —— 否则负控等于
    //     没做（无法区分「没请求」与「没观察到」）。
    const controlSeen = hitsFor(report.controlPath);
    if (controlSeen.length > 0) {
      expect(report.directPathOutcome).not.toBe('loaded');
    } else if (captureProven) {
      test.info().annotations.push({
        type: 'negative-control-request-unobserved',
        description:
          `请求通道可用（探针已被记录），但负控 ${report.controlPath} 的请求未被上报；` +
          `负控仅保留「直给逻辑路径播不出来」这一条证据（observationMode=${report.observationMode}）。`,
      });
    } else {
      test.info().annotations.push({
        type: 'request-capture-unavailable',
        description:
          'page.on(request) 连测试自己发的探针请求都没记到，故本次运行不把「零请求」当作证据：' +
          `observationMode=${report.observationMode}。`,
      });
    }

    // ⑥e 对照实验跑完之后再确认一次：这一整段时间里没有任何请求打到 app 私有路径。
    //     这是本用例的核心主张：**实际 app 缓存路径在完成/静置/释放之后一律不发 HTTP**。
    expect(
      hitsFor(report.path),
      `负控期间/之后 app 私有路径被请求了：${hitsFor(report.path).join(', ')}`,
    ).toEqual([]);

    // ⑦ 预载声明（core worker 消费的那个可选字段）
    expect(report.supportsPreloading).toBe(true);

    // ⑧ 对照：把一条**同目录但虚构**的逻辑路径**直接**给 audio.src（= 修之前的写法）
    //    在真实引擎里绝不可能播出来。只断言「没有成功」：dev server 对未知路径会回
    //    SPA 的 HTML，引擎可能报 error 也可能一直停在 readyState 0（超时）——
    //    两种都不是「能播」，而且都不确定。用虚构路径而非 `report.path`，是为了让
    //    这条对照产生的请求**不可能**与 app 适配器的请求混为一谈。
    expect(report.directPathOutcome).not.toBe('loaded');

    // ⑨ 解码：本机 WebKit 不支持 blob 子资源时如实降级，不伪造成「通过」
    if (report.durationMs > 0) {
      expect(Math.abs(report.durationMs - 250)).toBeLessThanOrEqual(30);
      expect(report.afterRelease).toBe(0);
    } else {
      test.info().annotations.push({
        type: 'webkit-blob-decode-unavailable',
        description:
          '本机 WebKit 无法加载任何 blob: 子资源（连 <img src=blob:…> 都 error；同字节走 data: 可解码），' +
          '因此只验证了「字节 → 真实 Blob URL → 真实 audio.src」这一段，时长解码未验证。',
      });
      // 失败原因必须是「播不了」，不能是「读不到文件 / 建不出 URL」
      expect(report.failure).toBe('无法播放语音音频');
    }
  });
});

/** 夹具页注入的全局（类型只在本文件用）。 */
declare global {
  interface Window {
    __speechClip?: {
      run(input: { bytes: number[]; nonce: string }): Promise<ClipReport>;
    };
  }
}

/** 让 `page` 的未使用告警闭嘴（本文件只用到了参数名）。 */
export type { Page };
