/**
 * mangaJaNaiFullModel.ts — iOS 原生「完整档」MangaJaNai 模型的按需下载 / 落盘 / 校验。
 *
 * ── 这个文件存在的理由 ─────────────────────────────────────────────────────────────
 *
 * `core/comic/mangaJaNaiFull.ts` 的 `model()` 是 Kotlin 逐行移植：它假设宿主提供
 * `MangaJaNaiHost.files`（`openWrite` / `read` / `rename` / `zip`）那一层第二套文件 API。
 * iOS 上没有那套东西，而 `FileSystemApi` 的 `writeFile` 只接收**整份** `Uint8Array` ——
 * 67,191,396 B 的 `full.onnx` 走 `writeFile` 会先让 WKWebView 里多出一份整文件拷贝，
 * 再把它转成一百多 MB 的 base64 字符串。所以原生侧不能复用 `model()` 的落盘方式，
 * 只能另开一条**流式**路径；本文件就是那条路径，且只有它一条。
 *
 * ── 复用而不是重写 ────────────────────────────────────────────────────────────────
 *
 *   • pin（67,191,396 B / `c985d6b7…9eb0`）、URL、目录名、文件名、分块大小
 *     **全部**从 `@core/comic/mangaJaNaiFull` 导入（`Kotlin L25-29` 的同一份常量），
 *     本文件不写第二个字面量 —— 否则包内 pin 与桥 pin 会各自漂移。
 *   • 校验 + 原子替换**不在这里实现**：原生插件已有完全兼容的原语
 *     `ReaderMangaModels.commitMangaJaNaiFullModel({ jobId })`
 *     （`ios/App/App/Plugins/ReaderMangaModelsPlugin.swift:779-816`）：它把
 *     `Documents/mangajanai/full/staging/<uuid>/full.onnx.part` 按 pin 逐字节
 *     size + SHA-256 核过后，用同目录 `replaceItemAt` 一步换到
 *     `Documents/mangajanai/full/full.onnx`，并在替换前丢掉缓存会话。
 *     失败时旧的已验证文件**一个字节都不动**；`.part` 留在原地等重试。
 *     这就是「probe exact hash/size + atomic commit」的可注入回调，不必再造一个。
 *   • 探测同样用原生原语 `mangaJaNaiFullStatus()`：它只做只读的 pin 校验，
 *     不创建目录、不下载、不碰会话，所以一次状态轮询不会打扰正在跑的推理。
 *
 * ── 三条硬约束 ────────────────────────────────────────────────────────────────────
 *
 * 1. **只有 native 才动网络/磁盘。** web / worker 上默认直接抛 `MangaJaNaiIoError`
 *    （`mangaJaNaiNative.ts` 同一套理由：那边没有插件，调了只会挂住）。测试/宿主装配
 *    可以用显式注入的 `ops` 绕过这层判断，但「有没有准备好」永远只由注入的
 *    `commit` 结果说话。
 * 2. **绝不产生假 ready。** `prepareMangaJaNaiFullModel` resolve 的充要条件是
 *    `commit` 返回 `available === true`（或 `probe` 已经确认在位的文件）。
 *    任何其它情况一律抛错：下载 404、字节数不符、摘要不符、commit 说 false、
 *    取消 —— 调用方拿到错误，而不是一个「看起来装好了」的路径。
 * 3. **临时文件有界且隔离。** 每次尝试用一个新的 UUID 目录
 *    `mangajanai/full/staging/<uuid>/full.onnx.part`，只写这一个文件；总量硬顶
 *    pin 的字节数（`append` 逐块写，永不把整份文件读回 JS，也不 base64 整份）；
 *    失败/取消时只删本次的 `.part` 与本次的空目录，**不**碰
 *    `full.onnx`、不碰别的 uuid 目录、不碰 `jobs/`、不碰 `mangajanai/` 下的任何其它东西。
 *    `prepare` 成功后原生已经把 `.part` 移走，所以正常路径不留垃圾。
 *
 * ── 并发 / 重试去重 ───────────────────────────────────────────────────────────────
 *
 * 同一目标的单飞（single-flight）：并发调用共享同一个 Promise，处理器只看到一次
 * 下载 + 一次 commit。失败后 Promise 立刻摘除，下一次调用是**新**的一次尝试
 * （失败会重下，而不是把错误缓存成永久状态）。join 进来的调用方拿到的是发起方的
 * 结果与错误，它自己的 `signal` 不参与取消 —— 这一点在 `signal` 的 JSDoc 里写明，
 * 因为「用第二个调用方的取消去打断所有人的下载」才是更难查的 bug。
 *
 * ── 给 Full 桥调用方的接口（`comicLoader` / `mangaJaNaiNative` 同级）──────────────
 *
 *   const install = await prepareMangaJaNaiFullModel(
 *     { fs: platform.fs, http: platform.http },
 *     { signal, onProgress: ({ written, total }) => report(written / total) },
 *   );
 *   // install.path   === 'mangajanai/full/full.onnx'（相对 Directory.Data == Documents）
 *   // install.bytes  === 67_191_396
 *   // install.sha256 === 'c985d6b7…9eb0'
 *   // install.reused === true 表示这次没有下载，文件本来就在
 *   // install.jobId  === 本次暂存目录的 UUID（reused 时为 null）
 *
 * 拿到 `install` 之后调 `ReaderMangaModels.enhanceMangaJaNaiFull({ jobId, width, height,
 * strength })`；`jobId` 是**作业** id，与这里的暂存 id 无关，两个都由调用方生成。
 */

import { Capacitor, registerPlugin } from '@capacitor/core';
import {
  MANGA_JANAI_FULL_DIRECTORY,
  MANGA_JANAI_FULL_MODEL_BYTES,
  MANGA_JANAI_FULL_SHA256,
  MANGA_JANAI_FULL_MODEL_URL,
  MANGA_JANAI_FULL_ONNX_FILE,
} from '@core/comic/mangaJaNaiFull';
import { MangaJaNaiIoError, mangaJaNaiModelDownloadFailed } from '@core/comic/mangaJaNai';
import { tr } from '@core/i18n/locale';
import { MODEL_DOWNLOAD_USER_AGENT } from '@core/mangatranslate/modelManager';
import type { FileSystemApi, HttpClient, HttpStreamResponse } from '@platform/interfaces';
import { nonThenablePlugin } from './pluginProxy';

/* ── 常量（路径形状来自 Swift 侧同一份契约，字节数/摘要来自 core）────────────────── */

/** `Documents/mangajanai/full`（`ReaderMangaModelsPlugin.swift:729` `fullModelFolder`）。 */
export const MANGA_JANAI_FULL_MODEL_DIRECTORY = MANGA_JANAI_FULL_DIRECTORY;
/** 唯一被接受的在位文件：`Documents/mangajanai/full/full.onnx`。 */
export const MANGA_JANAI_FULL_MODEL_PATH = `${MANGA_JANAI_FULL_DIRECTORY}/${MANGA_JANAI_FULL_ONNX_FILE}`;
/** 暂存根：`Documents/mangajanai/full/staging`（Swift `fullStagingFolder`）。 */
export const MANGA_JANAI_FULL_STAGING_DIRECTORY = `${MANGA_JANAI_FULL_DIRECTORY}/staging`;
/** 暂存文件名：Swift `fullModelFile + fullPartSuffix` == `full.onnx.part`。 */
export const MANGA_JANAI_FULL_PART_FILE = `${MANGA_JANAI_FULL_ONNX_FILE}.part`;
/** 单块写入上限 512 KiB（与 `nativeMangaModels` / 原生 `pinnedModel` 的读取块同量级）。 */
export const MANGA_JANAI_FULL_DOWNLOAD_CHUNK = 512 * 1024;
/** 单次下载墙钟上限 10 分钟（67 MB @ 慢速网络仍有余量，又不会永久占着单飞）。 */
export const MANGA_JANAI_FULL_DOWNLOAD_TIMEOUT_MS = 600_000;
/** 崩溃遗留的暂存目录超过 1 小时才算陈旧（同一次尝试不会跑这么久）。 */
export const MANGA_JANAI_FULL_STALE_STAGING_MS = 3_600_000;
/** 单次 `prepare` 最多清掉的陈旧暂存目录数（有界，绝不全目录通删）。 */
export const MANGA_JANAI_FULL_STALE_SWEEP_LIMIT = 4;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const SHA256_PATTERN = /^[0-9a-f]{64}$/u;

/* ── 原生桥（两个已有方法，签名逐字）─────────────────────────────────────────────── */

/**
 * `ReaderMangaModels` 上本文件用到的两个方法。
 *
 * 刻意只声明两个：`enhanceMangaJaNaiFull` 是调用方的事，`mangaJaNaiSelfTest` 是
 * DEBUG + 模拟器的钩子，都不该从这个模块里冒出来。
 */
export interface ReaderMangaModelsFullModelBridge {
  /** 只读 pin 校验：`{ available }`。不创建、不下载、不打开会话。 */
  mangaJaNaiFullStatus(): Promise<{ available: boolean }>;
  /**
   * 校验暂存 `.part`（size + SHA-256 + 普通文件 + 非符号链接）后原子替换
   * `full.onnx`，返回从**在位文件**读回的 `{ available }`。
   */
  commitMangaJaNaiFullModel(options: { jobId: string }): Promise<{ available: boolean }>;
}

/* ── 可注入的校验 / 提交回调 ─────────────────────────────────────────────────────── */

/** `commit` 的入参：暂存位置与 pin 一起给出，实现方不需要再猜路径。 */
export interface MangaJaNaiFullModelCommitInput {
  /** 本次暂存目录的 UUID（原生侧只按这个 id 拼路径，不接受调用方给路径）。 */
  readonly jobId: string;
  /** 期望落点（`mangajanai/full/full.onnx`），仅供断言/日志。 */
  readonly path: string;
  /** 暂存文件（`mangajanai/full/staging/<uuid>/full.onnx.part`）。 */
  readonly partPath: string;
  readonly bytes: number;
  readonly sha256: string;
}

/**
 * 校验 + 原子提交端口。默认实现就是上面那两个原生方法。
 *
 * 返回 `true` 的**唯一**合法理由是「pin 对上并且文件已经在位」；任何实现都不得
 * 在只是「写完了」时返回 true —— 本模块把 `true` 直接翻译成 resolve。
 */
export interface MangaJaNaiFullModelOps {
  /** 只读探测：`true` = 已有一个 pin 对得上的在位文件。异常按「没有」处理。 */
  probe(): Promise<boolean>;
  /** 逐字节校验暂存文件并原子替换；失败/校验不过返回 `false`。 */
  commit(input: MangaJaNaiFullModelCommitInput): Promise<boolean>;
}

/* ── 桥解析（与 mangaJaNaiNative.ts 同一套 override 约定）───────────────────────── */

let cachedBridge: ReaderMangaModelsFullModelBridge | null | undefined;
let bridgeOverride: ReaderMangaModelsFullModelBridge | null | undefined;

/** web / worker 一律 `null`：没有插件，调了只会 reject 或挂住。 */
export function nativeMangaJaNaiFullModelBridge(): ReaderMangaModelsFullModelBridge | null {
  if (cachedBridge !== undefined) return cachedBridge;
  cachedBridge = Capacitor.isNativePlatform()
    ? nonThenablePlugin(
        registerPlugin<ReaderMangaModelsFullModelBridge>('ReaderMangaModels'),
      )
    : null;
  return cachedBridge;
}

/** 只有测试/宿主装配需要替换桥；传 `undefined` 恢复默认解析。 */
export function setMangaJaNaiFullModelBridgeOverride(
  bridge: ReaderMangaModelsFullModelBridge | null | undefined,
): void {
  bridgeOverride = bridge;
  cachedBridge = undefined;
}

function resolveBridge(): ReaderMangaModelsFullModelBridge | null {
  return bridgeOverride !== undefined ? bridgeOverride : nativeMangaJaNaiFullModelBridge();
}

/**
 * 默认 `ops`：把两个原生方法包成「严格布尔」的端口。
 *
 * `available` 只认 `=== true`：原生侧任何形状漂移（`undefined`、`"true"`、缺字段）
 * 都必须落成「没准备好」，而不是被 truthy 判定放行。
 */
function defaultOps(): MangaJaNaiFullModelOps {
  const bridgeOf = (): ReaderMangaModelsFullModelBridge => {
    const bridge = resolveBridge();
    if (bridge === null) throw new MangaJaNaiIoError(tr('完整模型只能在 iOS 原生宿主上准备'));
    return bridge;
  };
  return {
    async probe(): Promise<boolean> {
      const status = await bridgeOf().mangaJaNaiFullStatus();
      return status?.available === true;
    },
    async commit(input: MangaJaNaiFullModelCommitInput): Promise<boolean> {
      // 路径与 pin 由本模块掌握；原生只接受 jobId，绝不从 JS 取路径。
      const result = await bridgeOf().commitMangaJaNaiFullModel({ jobId: input.jobId });
      return result?.available === true;
    },
  };
}

/* ── 注入面：平台、选项、结果 ────────────────────────────────────────────────────── */

/** `prepare` 需要的两个平台端口（故意只取这两个：别的都不该被这个模块用到）。 */
export interface MangaJaNaiFullModelPlatform {
  /** 必须是 `platform.fs`（iOS `Directory.Data` == `Documents`）。 */
  readonly fs: FileSystemApi;
  /** `platform.http`；用 `consume` 的流式通道，绝不 `request()` 整份进内存。 */
  readonly http: HttpClient;
}

/** 进度回调：`written ≤ total`，都在 pin 的字节数之内。 */
export interface MangaJaNaiFullModelProgress {
  readonly written: number;
  readonly total: number;
}

/** `prepare` 的可选项。 */
export interface PrepareMangaJaNaiFullModelOptions {
  /**
   * 取消信号。只对**发起**本次下载的调用方生效：并发 join 进来的调用方共享
   * 发起方的下载，它自己的 `signal` 不会打断别人的进度（见文件头「并发」）。
   */
  readonly signal?: AbortSignal | undefined;
  /** 进度观察者；抛错一律吞掉（观察者写坏了不能把一次正常下载变成失败）。 */
  readonly onProgress?: ((progress: MangaJaNaiFullModelProgress) => void) | undefined;
  /** 显式注入校验/提交端口（测试/宿主装配）；缺省用原生 `ReaderMangaModels`。 */
  readonly ops?: MangaJaNaiFullModelOps | undefined;
  /**
   * 测试缝：替换期望 pin。**默认绝不能传** —— 生产路径的 pin 只有一份，来自 core。
   * 即使传了也不会造成假 ready：resolve 仍然只由 `ops.commit()` 的返回值决定，
   * 而默认 `commit` 是原生按真 pin 校验的。
   */
  readonly expected?: { readonly bytes: number; readonly sha256: string } | undefined;
  /** 默认 `crypto.randomUUID()`；测试注入固定 UUID。 */
  readonly randomId?: (() => string) | undefined;
  /** 默认 `Date.now`；只用于陈旧暂存目录的判定。 */
  readonly now?: (() => number) | undefined;
}

/** `prepare` 成功后的结果。`path` 是相对 `Directory.Data` 的路径，可直接喂给 `fs`。 */
export interface MangaJaNaiFullModelInstall {
  readonly path: string;
  readonly bytes: number;
  readonly sha256: string;
  /** `true` = 这次没有下载，探测时文件就已经在位且 pin 对得上。 */
  readonly reused: boolean;
  /** 本次暂存目录的 UUID；`reused` 时为 `null`（没有暂存过任何东西）。 */
  readonly jobId: string | null;
}

/* ── 单飞 ───────────────────────────────────────────────────────────────────────── */

const inflight = new Map<string, Promise<MangaJaNaiFullModelInstall>>();

/**
 * 按需准备 `Documents/mangajanai/full/full.onnx`。
 *
 * 顺序：探测（已在位就直接返回）→ 流式下载到隔离的 `staging/<uuid>/full.onnx.part`
 * → 原生校验 + 原子提交 → 重新以 `commit` 的结论为准。任何一步失败都抛
 * `MangaJaNaiIoError` 或透传的错误，**不会**返回一个未经验证的路径。
 */
export function prepareMangaJaNaiFullModel(
  platform: MangaJaNaiFullModelPlatform,
  options: PrepareMangaJaNaiFullModelOptions = {},
): Promise<MangaJaNaiFullModelInstall> {
  const pin = options.expected ?? {
    bytes: MANGA_JANAI_FULL_MODEL_BYTES,
    sha256: MANGA_JANAI_FULL_SHA256,
  };

  const key = MANGA_JANAI_FULL_MODEL_PATH;
  const pending = inflight.get(key);
  if (pending !== undefined) return pending;

  const task = run(platform, options, pin);
  const settled = task.finally(() => {
    if (inflight.get(key) === settled) inflight.delete(key);
  });
  inflight.set(key, settled);
  return settled;
}

/* ── 主流程 ─────────────────────────────────────────────────────────────────────── */

type Pin = { readonly bytes: number; readonly sha256: string };

async function run(
  platform: MangaJaNaiFullModelPlatform,
  options: PrepareMangaJaNaiFullModelOptions,
  pin: Pin,
): Promise<MangaJaNaiFullModelInstall> {
  assertPin(pin);
  const { fs } = platform;
  const { signal } = options;
  throwIfAborted(signal);

  const ops = options.ops ?? defaultOps();
  if (options.ops === undefined && resolveBridge() === null) {
    // 默认 ops 在真正调用时也会抛，但这里提前把「web/worker 上根本没这条路」
    // 说清楚，而不是先让一次 67 MB 的流跑到一半才失败。
    throw new MangaJaNaiIoError(tr('完整模型只能在 iOS 原生宿主上准备'));
  }

  // 1. 探测：已在位就不下载。探测失败只当「未知 → 继续」，绝不当「已就绪」。
  let installed = false;
  try {
    installed = (await ops.probe()) === true;
  } catch {
    installed = false;
  }
  throwIfAborted(signal);
  if (installed) return install(pin, true, null);

  // 2. 下载到本次独占的暂存目录。
  const jobId = (options.randomId ?? randomUuid)();
  if (!UUID_PATTERN.test(jobId)) throw new MangaJaNaiIoError(tr('完整模型暂存标识无效'));
  const staging = `${MANGA_JANAI_FULL_STAGING_DIRECTORY}/${jobId.toLowerCase()}`;
  const partPath = `${staging}/${MANGA_JANAI_FULL_PART_FILE}`;

  await sweepStaleStaging(fs, jobId, options.now ?? Date.now);
  throwIfAborted(signal);

  try {
    await downloadTo(platform, pin, partPath, options);
    throwIfAborted(signal);
    const committed = (await ops.commit({
      jobId,
      path: MANGA_JANAI_FULL_MODEL_PATH,
      partPath,
      bytes: pin.bytes,
      sha256: pin.sha256,
    })) === true;
    if (!committed) throw new MangaJaNaiIoError(tr('完整模型校验失败'));
    // 原生成功了：`.part` 已被移走。暂存目录现在是空的，能删就删（删不掉不算失败）。
    await discardStaging(fs, staging, partPath);
    return install(pin, false, jobId);
  } catch (error) {
    // 失败/取消：只清本次暂存，在位文件（若已有一个已验证的）一个字节都不动。
    await discardStaging(fs, staging, partPath);
    throw error;
  }
}

function install(pin: Pin, reused: boolean, jobId: string | null): MangaJaNaiFullModelInstall {
  return {
    path: MANGA_JANAI_FULL_MODEL_PATH,
    bytes: pin.bytes,
    sha256: pin.sha256,
    reused,
    jobId,
  };
}

/* ── 下载（有界流式，整份文件永不进 JS 内存）─────────────────────────────────────── */

async function downloadTo(
  platform: MangaJaNaiFullModelPlatform,
  pin: Pin,
  partPath: string,
  options: PrepareMangaJaNaiFullModelOptions,
): Promise<void> {
  const { fs, http } = platform;
  if (typeof http.consume !== 'function') {
    // 没有流式通道就只剩 `request()`（整份 67 MB 进 JS 内存 + base64），
    // 那正是本文件要避免的事 —— 显式失败，不静默降级。
    throw new MangaJaNaiIoError(tr('完整模型无法流式下载'));
  }
  const append = fs.appendFile;
  if (typeof append !== 'function') {
    // 只写 `writeFile` 就必须先拼出整份字节；拒绝而不是把 67 MB 复制进 JS。
    throw new MangaJaNaiIoError(tr('完整模型无法流式写入'));
  }

  // 新建/截断**本次自己的** `.part`；iOS 适配器的 `recursive: true` 会顺带建目录。
  await fs.writeFile(partPath, new Uint8Array(0));

  const write = async (response: HttpStreamResponse): Promise<void> => {
    if (response.status !== 200) {
      throw new MangaJaNaiIoError(mangaJaNaiModelDownloadFailed(response.status));
    }
    if (!isHttpsUrl(response.url)) {
      throw new MangaJaNaiIoError(tr('完整模型下载地址无效'));
    }
    // 声明长度必须**正好**等于 pin：多了是别的文件，少了是断流/占位页，两种都别写盘。
    if (!Number.isSafeInteger(response.size) || response.size !== pin.bytes) {
      throw new MangaJaNaiIoError(tr('完整模型大小不符'));
    }
    let written = 0;
    let lastReport = 0;
    for await (const chunk of response.chunks) {
      throwIfAborted(options.signal);
      if (written + chunk.length > pin.bytes) {
        throw new MangaJaNaiIoError(tr('完整模型大小不符'));
      }
      await append.call(fs, partPath, chunk);
      written += chunk.length;
      const at = Date.now();
      if (at - lastReport > 150) {
        lastReport = at;
        report(options.onProgress, written, pin.bytes);
      }
    }
    if (written !== pin.bytes) throw new MangaJaNaiIoError(tr('完整模型大小不符'));
    report(options.onProgress, written, pin.bytes);
  };

  await http.consume(
    {
      url: MANGA_JANAI_FULL_MODEL_URL,
      method: 'GET',
      headers: { 'User-Agent': MODEL_DOWNLOAD_USER_AGENT },
      timeoutMs: MANGA_JANAI_FULL_DOWNLOAD_TIMEOUT_MS,
      // 硬顶就是 pin：`httpResponseLimit` 只要求 1..512 MiB。
      maxResponseBytes: pin.bytes,
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    },
    write,
  );
}

/* ── 清理（只碰本次自己的路径）──────────────────────────────────────────────────── */

interface RemovableDirectoryFs {
  removeDirectory?(path: string): Promise<void>;
}

/** 删本次的 `.part`，再尽力删本次的空暂存目录。任何失败都不外溢。 */
async function discardStaging(
  fs: FileSystemApi,
  staging: string,
  partPath: string,
): Promise<void> {
  try {
    await fs.delete(partPath);
  } catch {
    /* 已经没了 / 只读：清理是尽力而为，不能覆盖真正要抛的错误 */
  }
  const removeDirectory = (fs as FileSystemApi & RemovableDirectoryFs).removeDirectory;
  if (typeof removeDirectory !== 'function') return;
  try {
    await removeDirectory.call(fs, staging);
  } catch {
    /* 目录非空或不存在都不影响结果 */
  }
}

/**
 * 清掉崩溃遗留的陈旧暂存目录：只认 **UUID 形状** 的名字、跳过本次、必须有可读的
 * 修改时间且早于 `MANGA_JANAI_FULL_STALE_STAGING_MS`，每次最多删
 * `MANGA_JANAI_FULL_STALE_SWEEP_LIMIT` 个。任何一步拿不到信息就跳过 —— 宁可留垃圾，
 * 也不猜着删。
 */
async function sweepStaleStaging(
  fs: FileSystemApi,
  currentJobId: string,
  now: () => number,
): Promise<void> {
  const lastModified = fs.lastModified?.bind(fs);
  if (lastModified === undefined) return;
  const removeDirectory = (fs as FileSystemApi & RemovableDirectoryFs).removeDirectory;
  if (typeof removeDirectory !== 'function') return;

  let names: string[];
  try {
    names = await fs.list(MANGA_JANAI_FULL_STAGING_DIRECTORY);
  } catch {
    return;
  }
  const deadline = now() - MANGA_JANAI_FULL_STALE_STAGING_MS;
  let removed = 0;
  for (const name of names) {
    if (removed >= MANGA_JANAI_FULL_STALE_SWEEP_LIMIT) return;
    if (!UUID_PATTERN.test(name) || name.toLowerCase() === currentJobId.toLowerCase()) continue;
    const directory = `${MANGA_JANAI_FULL_STAGING_DIRECTORY}/${name.toLowerCase()}`;
    try {
      if ((await lastModified(directory)) > deadline) continue;
      await removeDirectory.call(fs, directory);
      removed += 1;
    } catch {
      /* 目录不存在 / 无 mtime / 删除失败：跳过，绝不影响本次下载 */
    }
  }
}

/* ── 小工具 ─────────────────────────────────────────────────────────────────────── */

function assertPin(pin: { readonly bytes: number; readonly sha256: string }): void {
  if (!Number.isSafeInteger(pin.bytes) || pin.bytes <= 0) {
    throw new MangaJaNaiIoError(tr('完整模型字节数无效'));
  }
  if (typeof pin.sha256 !== 'string' || !SHA256_PATTERN.test(pin.sha256)) {
    throw new MangaJaNaiIoError(tr('完整模型摘要无效'));
  }
}

function isHttpsUrl(url: unknown): boolean {
  if (typeof url !== 'string') return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && parsed.username === '' && parsed.password === '';
  } catch {
    return false;
  }
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted === true) throw new DOMException('已取消完整模型下载', 'AbortError');
}

function report(
  observer: ((progress: MangaJaNaiFullModelProgress) => void) | undefined,
  written: number,
  total: number,
): void {
  if (observer === undefined) return;
  try {
    observer({ written, total });
  } catch {
    /* 观察者的异常不能中断下载 */
  }
}

/**
 * `crypto.randomUUID` 只在安全上下文可用；`capacitor://localhost` 属于安全上下文，
 * 但测试宿主不保证，故留一条手搓 v4。两条都拿不到随机源时不伪造 id。
 */
function randomUuid(): string {
  const source = globalThis.crypto;
  if (typeof source?.randomUUID === 'function') return source.randomUUID();
  if (typeof source?.getRandomValues !== 'function') {
    throw new MangaJaNaiIoError(tr('完整模型无法生成暂存标识：宿主缺少随机源'));
  }
  const bytes = new Uint8Array(16);
  source.getRandomValues(bytes);
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (value) => value.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
