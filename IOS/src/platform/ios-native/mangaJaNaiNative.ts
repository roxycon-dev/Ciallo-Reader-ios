/**
 * mangaJaNaiNative.ts — iOS 侧 MangaJaNai 原生增强（手机档 + 完整档）的桥接层。
 *
 * 职责边界（刻意保持很窄）：
 *   • 与 `ReaderMangaModels` 插件对话（签名逐字如下）。
 *   • 在自己的 UUID 作业目录里搬运 `input.argb` / `output.argb`（LE 打包 Uint32 ARGB）。
 *   • 校验尺寸与结果；任何失败都抛错，**绝不**把原图当成"已增强"返回。
 *   • 无论成功/失败/取消，只删除本作业自己写出的两个文件，并在宿主支持时
 *     删除本作业自己的空目录（不动 `jobs/` 父目录、兄弟作业或模型）。
 *   • 对外提供可被 UI 订阅的可用性快照（`available` / `subscribe` / `refresh`）。
 *
 * ── 两档共用一条作业路径 ──────────────────────────────────────────────────────────
 * Swift 侧 `enhanceMangaJaNaiFull` 用的**就是**手机档的作业目录、文件名与 LE ARGB 契约
 * （`ReaderMangaModelsPlugin.swift:858-867`：只有模型、会话与引擎不同）。所以这里不写
 * 第二套搬运/清理代码：`runMobileMangaJaNaiJob` 按 `mode` 只挑一个桥方法，其余逐字节
 * 相同，输入上限也沿用同一个 `MANGA_JANAI_MAX_PIXELS`（Swift `fullMaxInputPixels`
 * 同一个值）。完整档的输出也落在同一个上限内：Swift `outputSize` 的 3200 长边 /
 * 4_000_000 面积预算让它永远小于输入上限，所以输出校验不需要第二个常数。
 *
 * 完整档的**模型就绪**判定不在本文件：它由 `mangaJaNaiFullModel` 的
 * `mangaJaNaiFullStatus()`（只读 pin 校验）与 `commitMangaJaNaiFullModel` 负责。本文件
 * 只把那条只读状态接到同一套订阅形状上（`mangaJaNaiFullAvailable` / `prepareMangaJaNaiFull`）。
 *
 * 为什么桥接层单独成文件：`src/core/**` 是纯 TypeScript（不许碰 Capacitor / DOM），
 * 而 `src/platform/raster/**` 负责光栅与文件；把"作业目录 + 桥调用 + 清理"收在一处，
 * 才能让 `comicLoader` 只保留一行注入，也让本文件成为唯一可以断言
 * 「不在 worker / web 里调桥」的地方。
 *
 * ── 原生侧契约（`ios/App/App/Plugins/ReaderMangaModelsPlugin.swift`）──────────────
 *
 *   mangaJaNaiMobileStatus(): Promise<{ available: boolean }>
 *   enhanceMangaJaNaiMobile(options: {
 *     jobId: string; width: number; height: number; strength: number;
 *   }): Promise<{ width: number; height: number }>
 *   enhanceMangaJaNaiFull(options: {                       // 同一作业目录/文件契约
 *     jobId: string; width: number; height: number; strength: number;
 *   }): Promise<{ width: number; height: number }>
 *
 * 文件位置：`Documents/mangajanai/jobs/<uuid>/input.argb`（读入）与
 * `.../output.argb`（写出）。这里的 fs 路径是相对 `Directory.Data` 的，而 iOS 上
 * `Directory.Data` **就是** `Documents`（`@capacitor/filesystem` 文档：
 * "On iOS it will use the Documents directory"），所以 `mangajanai/jobs/<uuid>/input.argb`
 * 与原生侧看到的 `Documents/mangajanai/jobs/<uuid>/input.argb` 是同一个文件。
 * 反过来，若把作业目录放到 `Directory.Library` / `Directory.Cache`，原生侧就找不到，
 * 因此 `comicLoader` 必须传 `platform.fs`（Data/Documents）而不是别的目录适配器。
 *
 * 文件格式：行主序 `width * height` 个 `UInt32`，**小端**打包（每像素 4 字节，
 * 依次 `A << 24 | R << 16 | G << 8 | B` 的低→高字节）。这与 Swift 侧
 * `ReaderMangaJaNaiEngine` 的 ARGB 顺序、以及 `parity/fixtures/*.parity.json` 里
 * 光栅摘要的小端约定一致。显式按字节打包而不是直接 `new Uint8Array(data.buffer)`，
 * 是为了不受宿主字节序影响（`Data` 的字节顺序是契约的一部分）。
 *
 * 上限：输入像素 ≤ `16_777_216`（4K 级整页 × 稍大余量）。超过就拒绝，不切片——
 * 切片是 `MangaJaNai` 引擎自己的事，桥接层只守住"不会写出一个天大的文件"。
 *
 * 分块：`platform.fs` 的 `appendFile` / `readRange` 是可选端口，存在时按
 * `MANGA_JANAI_CHUNK_PIXELS`（512 KiB = 131_072 px）分块写/读，避免为 16M 像素再复制
 * 一份 64 MiB 的整文件缓冲；缺失时回落到一次性 `writeFile` / `readFile`（内存峰值更高，
 * 但语义相同，且这是唯一能产出该文件的方式）。
 *
 * **块大小受原生侧硬约束**：`ReaderDocuments.readRange` 的 `length` 只接受
 * `1...512 * 1024` 字节（`ios/App/App/Plugins/ReaderDocumentsPlugin.swift`），
 * 超界直接 reject「文件读取范围无效」。所以块必须是 **≤ 512 KiB 字节**，也就是
 * ≤ 131_072 像素 —— 早先写成 262_144 px（1 MiB）时，凡是输出超过 131_072 像素的页
 * （真实漫画页几乎都超）第一块读取就被原生拒绝，增强在真机上必然失败，而
 * 96×96 / 360×280 的夹具页恰好都在阈值内，所以测试全绿也看不出来。
 * `tests/unit/nativeMangaJaNaiChunkBudget.test.ts` 直接读 Swift 的区间来钉住这条。
 */

import { Capacitor, registerPlugin } from '@capacitor/core';
import type { PixImage } from '@core/comic/comicPixOps';
import type { FileSystemApi } from '@platform/interfaces';
import { nonThenablePlugin } from './pluginProxy';
import {
  nativeMangaJaNaiFullModelBridge,
  prepareMangaJaNaiFullModel,
  type MangaJaNaiFullModelInstall,
  type MangaJaNaiFullModelPlatform,
  type PrepareMangaJaNaiFullModelOptions,
} from './mangaJaNaiFullModel';

/* ── 契约常量 ─────────────────────────────────────────────────────────────────── */

/** 作业根目录：iOS `Documents/mangajanai/jobs`（fs 侧为 `Directory.Data` 相对路径）。 */
export const MANGA_JANAI_JOB_ROOT = 'mangajanai/jobs';
/** 桥读入的文件名（Swift 侧只认这两个名字）。 */
export const MANGA_JANAI_INPUT_FILE = 'input.argb';
/** 桥写出的文件名。 */
export const MANGA_JANAI_OUTPUT_FILE = 'output.argb';
/** 输入像素上限：16_777_216 px（64 MiB 的 ARGB 光栅）。 */
export const MANGA_JANAI_MAX_PIXELS = 16_777_216;
/**
 * 单块像素数：131_072 px = 512 KiB。
 *
 * 这个值不是"性能调优"，而是原生端口的**上限**：`ReaderDocuments.readRange` 只接受
 * `1...512 * 1024` 字节的 `length`。块再大一点，真机上每一页第一块读取就被 reject，
 * 而这种失败在夹具页（96×96 / 360×280）上永远不会出现。
 */
export const MANGA_JANAI_CHUNK_PIXELS = 131_072;
/** 单块字节数（= 原生 `readRange` 的允许上限，1 px = 4 B）。 */
export const MANGA_JANAI_CHUNK_BYTES = MANGA_JANAI_CHUNK_PIXELS * 4;

/* ── 桥接口（`ReaderMangaModels` 的增强方法）────────────────────────────────────── */

/**
 * `ReaderMangaModels.mangaJaNaiMobileStatus` / `.enhanceMangaJaNaiMobile` /
 * `.enhanceMangaJaNaiFull`。
 *
 * 只声明这三个方法：本模块不碰 det / rec / bubble 三个翻译模型，也不碰
 * `mangaJaNaiSelfTest`（那是 DEBUG + 模拟器的自检钩子）。完整档的
 * `mangaJaNaiFullStatus` / `commitMangaJaNaiFullModel` 属于
 * `mangaJaNaiFullModel`，这里只用它的只读状态（见文件下方的 readiness）。
 */
export interface ReaderMangaModelsMobileBridge {
  mangaJaNaiMobileStatus(): Promise<{ available: boolean }>;
  enhanceMangaJaNaiMobile(options: {
    jobId: string;
    width: number;
    height: number;
    strength: number;
  }): Promise<{ width: number; height: number }>;
  /**
   * 完整档：与手机档同一个作业目录与文件格式，只有模型/会话/引擎不同。
   *
   * 类型上**必须**声明，这样宿主装配漏接会在编译期就暴露；运行时仍然核一次
   * `typeof === 'function'`（插件对象来自 `registerPlugin`，运行时不经过类型检查），
   * 缺失时抛一条清楚的错误，而不是静默 no-op 或 `undefined is not a function`。
   */
  enhanceMangaJaNaiFull(options: {
    jobId: string;
    width: number;
    height: number;
    strength: number;
  }): Promise<{ width: number; height: number }>;
}

/** 需要一次原生增强的档位（= core 的 `NativeEnhanceMode`）。 */
export type MangaJaNaiNativeMode = 'MANGAJANAI' | 'MANGAJANAI_FULL';

/** 注入 `processWithMobileMangaJaNai` 的增强缝：给已准备好的位图，换回增强后的位图。 */
export type MobileMangaJaNaiEnhancer = (
  src: PixImage,
  strength: number,
  mode?: MangaJaNaiNativeMode,
) => Promise<PixImage>;

/** 解析结果：`null` = 当前宿主没有这个桥（web / worker / 测试未注入）。 */
export type ReaderMangaJaNaiBridgeOrNull = ReaderMangaModelsMobileBridge | null;

/**
 * 完整档就绪探测的形状：只要 `mangaJaNaiFullStatus()`。
 *
 * 用结构类型而不是 `mangaJaNaiFullModel` 的完整桥接口，是为了让测试能只给一个方法，
 * 也为了让「readiness 只读状态、不下载」这件事在类型上就成立。
 */
export type MangaJaNaiFullStatusBridge = {
  /** 只读 pin 校验；`available` 只认 `=== true`。 */
  mangaJaNaiFullStatus(): Promise<{ available: boolean }>;
};

/** 解析结果：`null` = 当前宿主没有原生插件（web / worker / 测试未注入）。 */
export type MangaJaNaiFullStatusBridgeOrNull = MangaJaNaiFullStatusBridge | null;

let fullStatusOverride: MangaJaNaiFullStatusBridgeOrNull | undefined;

/**
 * 完整档**就绪探测**用的桥。
 *
 * 与 `mangaJaNaiFullModel.nativeMangaJaNaiFullModelBridge()` 是同一个插件、同一个
 * `mangaJaNaiFullStatus()`；本模块不自己缓存它（那边已经缓存过一次解析），只提供
 * 一个**本模块自己的** override 点：就绪快照是 UI 的 `useSyncExternalStore` 数据源，
 * 装配/测试要能确定地指向某个桥，而不是跟着别的模块的 override 悄悄变。
 */
export function nativeMangaJaNaiFullStatusBridge(): MangaJaNaiFullStatusBridgeOrNull {
  return nativeMangaJaNaiFullModelBridge();
}

/** 只有测试/宿主装配需要替换；传 `undefined` 恢复默认解析。 */
export function setMangaJaNaiFullStatusBridgeOverride(
  bridge: MangaJaNaiFullStatusBridgeOrNull | undefined,
): void {
  fullStatusOverride = bridge;
}

function resolveFullStatusBridge(): MangaJaNaiFullStatusBridgeOrNull {
  return fullStatusOverride !== undefined ? fullStatusOverride : nativeMangaJaNaiFullStatusBridge();
}

/* ── 纯函数：图幅 / 强度 / 路径 ──────────────────────────────────────────────────── */

/** Kotlin `tone.enhanceStrength.coerceIn(0, 100) / 100f` 的等价物；非有限值按 0。 */
export function normalizeMangaJaNaiStrength(strength: number): number {
  if (!Number.isFinite(strength)) return 0;
  return Math.min(Math.max(strength, 0), 1);
}

/**
 * `Documents/mangajanai/jobs/<uuid>`。
 *
 * `jobId` 由本模块生成，但它是**跨进程**的路径片段，因此仍然按 UUID 形状校验：
 * 一个被污染的 id（`../book.db`）会让删除逻辑碰到别人的文件，这是唯一不能含糊的地方。
 */
export function mangaJaNaiJobDirectory(jobId: string): string {
  if (typeof jobId !== 'string' || !UUID_PATTERN.test(jobId)) {
    throw new Error('MangaJaNai 作业标识无效');
  }
  return `${MANGA_JANAI_JOB_ROOT}/${jobId.toLowerCase()}`;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

/* ── 原生桥解析 ─────────────────────────────────────────────────────────────────── */

let cachedBridge: ReaderMangaJaNaiBridgeOrNull | undefined;

/**
 * Web / worker 一律返回 `null`。
 *
 * `Capacitor.isNativePlatform()` 在浏览器与 jsdom 里都是 `false`，所以两个理由各自成立：
 * ① web 上没有这个插件（调了只会 reject 或挂住）；② worker 里没有 Capacitor 桥
 * （`registerPlugin` 的 proxy 在 worker 上下文里没有 handler）。调用点还有
 * `assertMainThread()` 兜底，但这里就不把 proxy 造出来。
 */
export function nativeMangaJaNaiMobileBridge(): ReaderMangaJaNaiBridgeOrNull {
  if (cachedBridge !== undefined) return cachedBridge;
  cachedBridge = Capacitor.isNativePlatform()
    ? nonThenablePlugin(registerPlugin<ReaderMangaModelsMobileBridge>('ReaderMangaModels'))
    : null;
  return cachedBridge;
}

/** 只有测试/宿主装配需要替换桥；传 `undefined` 恢复默认解析。 */
export function setMangaJaNaiMobileBridgeOverride(
  bridge: ReaderMangaJaNaiBridgeOrNull | undefined,
): void {
  override = bridge;
  cachedBridge = undefined;
}

let override: ReaderMangaJaNaiBridgeOrNull | undefined;

function resolveBridge(): ReaderMangaJaNaiBridgeOrNull {
  return override !== undefined ? override : nativeMangaJaNaiMobileBridge();
}

/**
 * worker 里绝不调桥：`WorkerGlobalScope` 只在 worker 作用域存在，`window` 只在这边存在。
 * 命中就抛——静默失败会让一次增强看起来"没生效"，比直接报错更难查。
 */
function assertMainThread(): void {
  if (typeof WorkerGlobalScope !== 'undefined' && typeof window === 'undefined') {
    throw new Error('MangaJaNai 移动端增强只能在主线程调用');
  }
}

/* ── 可用性（UI 的 useSyncExternalStore 形状）───────────────────────────────────── */

/**
 * 共享可用性快照（两档共用同一台状态机）。
 *
 * 初值 `false`：在探测结果回来之前，调用方按"不可用"处理 —— 于是 `MANGAJANAI` /
 * `MANGAJANAI_FULL` 走各自的显式抛错路径（加载器回落原图且不写缓存），不会出现
 * "先假装增强过"的窗口。
 */
export class MangaJaNaiAvailability {
  private readonly listeners = new Set<() => void>();
  private state = false;
  private pending: Promise<boolean> | null = null;

  /**
   * @param probe 每次探测的真相来源。必须自己把"宿主没有桥 / 调用失败"翻译成
   *   `false` —— `refresh()` 只把异常当不可用，不会替探测方猜。
   */
  constructor(private readonly probe: () => Promise<boolean>) {}

  /** 当前快照（同一值不产生新对象，可直接喂给 `useSyncExternalStore`）。 */
  available(): boolean {
    return this.state;
  }

  /** 订阅变化；返回幂等的取消订阅函数。监听者抛错不影响其它订阅方。 */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /**
   * 向原生核对一次。并发调用共享同一次探测（模型下载完成后的连点不会打爆桥）。
   * 永远 resolve：探测失败等于"不可用"，由 UI 决定要不要提示。
   */
  refresh(): Promise<boolean> {
    if (this.pending !== null) return this.pending;
    const probe = (async (): Promise<boolean> => {
      try {
        return this.publish((await this.probe()) === true);
      } catch {
        return this.publish(false);
      }
    })();
    const settled = probe.finally(() => {
      if (this.pending === settled) this.pending = null;
    });
    this.pending = settled;
    return settled;
  }

  private publish(next: boolean): boolean {
    if (next === this.state) return this.state;
    this.state = next;
    for (const listener of [...this.listeners]) {
      if (!this.listeners.has(listener)) continue;
      try {
        listener();
      } catch {
        /* 订阅方的异常不能影响可用性状态机 */
      }
    }
    return this.state;
  }

  /**
   * 记录一个**原生已证明**的结论（例如原子提交刚刚成功），跳过再探一次桥。
   *
   * 只该被本模块内拿着原生证据的路径调用（`prepareMangaJaNaiFull` 的 install 结果）；
   * UI 与其它调用方只能 `refresh()`，让桥自己说话。
   */
  confirm(next: boolean): boolean {
    return this.publish(next);
  }
}

/**
 * 手机档快照。`bridge` 取的是**每次探测时**的解析结果，装配替换后无需重建本实例。
 *
 * 没有桥（web / worker）时直接 `false` 且不打桥 —— 与 `resolveBridge()` 的
 * `null` 语义一致，也是"worker 里绝不调桥"的又一道保证。
 */
export class MangaJaNaiMobileAvailability extends MangaJaNaiAvailability {
  constructor(bridge: () => ReaderMangaJaNaiBridgeOrNull = resolveBridge) {
    super(async () => {
      const resolved = bridge();
      if (resolved === null) return false;
      const status = await resolved.mangaJaNaiMobileStatus();
      return status?.available === true;
    });
  }
}

/**
 * 完整档快照：只读 `ReaderMangaModels.mangaJaNaiFullStatus()`（Swift 侧 size + SHA-256
 * 校验在位文件，不建目录、不下载、不碰会话）。**不做下载**——准备模型是
 * `prepareMangaJaNaiFull()` 的显式动作，UI 点一次才发生。
 */
export class MangaJaNaiFullAvailability extends MangaJaNaiAvailability {
  /**
   * 缺省探测 = `resolveFullStatusBridge()`（web / worker 上为 `null`，于是立刻 `false`
   * 且不打桥）；测试/装配可以传一个只读桥替换。
   */
  constructor(bridge: MangaJaNaiFullStatusBridgeOrNull | undefined = undefined) {
    super(async () => {
      const resolved = bridge === undefined ? resolveFullStatusBridge() : bridge;
      if (resolved === null) return false;
      const status = await resolved.mangaJaNaiFullStatus();
      return status?.available === true;
    });
  }
}

let sharedAvailability: MangaJaNaiMobileAvailability | null = null;
let sharedFullAvailability: MangaJaNaiFullAvailability | null = null;

/** 手机档共享实例（懒建，桥在每次探测时才解析，装配替换后无需重建）。 */
export function mangaJaNaiMobileAvailability(): MangaJaNaiMobileAvailability {
  return (sharedAvailability ??= new MangaJaNaiMobileAvailability());
}

/** 完整档共享实例（同上；只读状态，不含任何下载）。 */
export function mangaJaNaiFullAvailability(): MangaJaNaiFullAvailability {
  return (sharedFullAvailability ??= new MangaJaNaiFullAvailability());
}

/** `true` = 上一次探测确认原生增强会话就绪。同步、无副作用（UI 每帧读）。 */
export function mangaJaNaiMobileAvailable(): boolean {
  return mangaJaNaiMobileAvailability().available();
}

/** 订阅可用性变化；返回幂等的取消订阅函数。 */
export function subscribeMangaJaNaiMobileAvailability(listener: () => void): () => void {
  return mangaJaNaiMobileAvailability().subscribe(listener);
}

/** 重新向原生核对；`false` 表示当前不可用（或运行在 web / worker 上）。 */
export function refreshMangaJaNaiMobileAvailability(): Promise<boolean> {
  return mangaJaNaiMobileAvailability().refresh();
}

/**
 * `true` = `Documents/mangajanai/full/full.onnx` 已通过 pin 校验（**不是**"文件存在"）。
 * 与手机档同一个订阅形状，供 UI 的 `useSyncExternalStore` 直接取用。
 */
export function mangaJaNaiFullAvailable(): boolean {
  return mangaJaNaiFullAvailability().available();
}

/** 订阅完整档就绪变化；返回幂等的取消订阅函数。 */
export function subscribeMangaJaNaiFullAvailability(listener: () => void): () => void {
  return mangaJaNaiFullAvailability().subscribe(listener);
}

/** 重新核对完整档在位模型；`false` 表示未安装 / 校验不过 / 没有原生宿主。 */
export function refreshMangaJaNaiFullAvailability(): Promise<boolean> {
  return mangaJaNaiFullAvailability().refresh();
}

/**
 * UI 的显式动作：安装完整档权重（流式下载 → 原生校验 + 原子提交），然后刷新就绪快照。
 *
 * 薄封装：真正的下载/校验/提交全在 `prepareMangaJaNaiFullModel`，这里只做两件事：
 * ① 省略 `platform` 时取 `getPlatform()`（动态 import，避免 index ↔ ios-native 的静态
 * 循环依赖）；② 把结果同步进订阅状态 —— 成功时这是**原生已证明**的结论（commit 按 pin
 * 逐字节校验过在位文件），失败时只把快照对齐到原生此刻的真实状态，绝不写死成
 * "永久不可用"（已有的已验证文件可能完好，用户重试就能成功）。
 */
export async function prepareMangaJaNaiFull(
  platform?: MangaJaNaiFullModelPlatform,
  options: PrepareMangaJaNaiFullModelOptions = {},
): Promise<MangaJaNaiFullModelInstall> {
  try {
    const target = platform ?? (await defaultFullModelPlatform());
    const install = await prepareMangaJaNaiFullModel(target, options);
    // commit 的 `true` 就是「pin 对上且文件已在位」，可以直接落成就绪态，不必再打一次桥。
    mangaJaNaiFullAvailability().confirm(true);
    return install;
  } catch (error) {
    // 失败不等于"没有模型"：以原生只读状态为准，再原样抛出。
    await mangaJaNaiFullAvailability().refresh();
    throw error;
  }
}

/** 懒解析的平台端口（只有真正要下载时才把 `@platform/index` 拉进来）。 */
async function defaultFullModelPlatform(): Promise<MangaJaNaiFullModelPlatform> {
  const { getPlatform } = await import('@platform/index');
  const platform = getPlatform();
  return { fs: platform.fs, http: platform.http };
}

/* ── LE 打包 / 解包（有界分块的基础）───────────────────────────────────────────── */

/** `pixels[offset, offset + count)` → 小端字节。 */
function encodePixels(pixels: Uint32Array, offset: number, count: number): Uint8Array {
  const bytes = new Uint8Array(count * 4);
  for (let index = 0; index < count; index += 1) {
    const value = pixels[offset + index]! >>> 0;
    const at = index * 4;
    bytes[at] = value & 0xff;
    bytes[at + 1] = (value >>> 8) & 0xff;
    bytes[at + 2] = (value >>> 16) & 0xff;
    bytes[at + 3] = (value >>> 24) & 0xff;
  }
  return bytes;
}

/** 小端字节 → `target[offset, offset + count)`；长度必须正好 `count * 4`。 */
function decodePixels(bytes: Uint8Array, target: Uint32Array, offset: number, count: number): void {
  if (bytes.length !== count * 4) throw new Error('MangaJaNai 光栅文件长度不符');
  for (let index = 0; index < count; index += 1) {
    const at = index * 4;
    target[offset + index] =
      ((bytes[at]! | (bytes[at + 1]! << 8) | (bytes[at + 2]! << 16) | (bytes[at + 3]! << 24)) >>> 0);
  }
}

/* ── 作业目录读写 ─────────────────────────────────────────────────────────────── */

/**
 * 写 `input.argb`。有 `appendFile` 时分块（512 KiB/次，与原生 `readRange` 的允许区间
 * 同量级，桥载荷因此有界），否则一次性写整份。
 * 只写这一个文件：`createDirectory` 由 `writeFile(recursive)` 承担（`appendFile`
 * 的分块只在首块 `writeFile` 之后发生，因此目录一定已存在）。
 */
async function writePixels(fs: FileSystemApi, path: string, data: Uint32Array): Promise<void> {
  const append = fs.appendFile;
  if (append === undefined) {
    await fs.writeFile(path, encodePixels(data, 0, data.length));
    return;
  }
  for (let offset = 0; offset < data.length; offset += MANGA_JANAI_CHUNK_PIXELS) {
    const count = Math.min(MANGA_JANAI_CHUNK_PIXELS, data.length - offset);
    const chunk = encodePixels(data, offset, count);
    if (offset === 0) await fs.writeFile(path, chunk);
    else await append.call(fs, path, chunk);
  }
}

/**
 * 读 `output.argb`，长度必须严格等于 `pixels * 4`。
 * 短了 = 原生只写了半张图（结果不可用），长了 = 不是本次作业的文件，两种都拒绝。
 */
async function readPixels(
  fs: FileSystemApi,
  path: string,
  width: number,
  height: number,
): Promise<Uint32Array> {
  const pixels = width * height;
  const data = new Uint32Array(pixels);
  const readRange = fs.readRange;
  if (readRange !== undefined) {
    for (let offset = 0; offset < pixels; offset += MANGA_JANAI_CHUNK_PIXELS) {
      const count = Math.min(MANGA_JANAI_CHUNK_PIXELS, pixels - offset);
      const bytes = await readRange.call(fs, path, offset * 4, count * 4);
      decodePixels(bytes, data, offset, count);
    }
    return data;
  }
  decodePixels(await fs.readFile(path), data, 0, pixels);
  return data;
}

/** 写完之后按宿主能力再核一次字节数（`size` 是可选端口）。 */
async function assertFileBytes(fs: FileSystemApi, path: string, bytes: number): Promise<void> {
  if (fs.size === undefined) return;
  const actual = await fs.size(path);
  if (actual !== bytes) throw new Error('MangaJaNai 输入光栅写入不完整');
}

/**
 * `removeDirectory` 是 iOS 适配器（`Filesystem.rmdir(recursive)`）与内存测试替身
 * 已有的能力，但不在 `FileSystemApi` 端口上；按能力取用，缺失时只清文件。
 */
interface RemovableJobDirectoryFs {
  removeDirectory?(path: string): Promise<void>;
}

/**
 * 删本作业自己的两个文件，再删**本作业自己的** `jobs/<uuid>` 目录。
 *
 * 刻意不 `list(jobs)` + 通删、也不删 `jobs/` 父目录：`mangajanai/` 下可能还有模型
 * （`full/full.onnx`）、OCR 或别的数据，`jobs/` 下也可能有并发作业的目录。
 * 这里只传 `mangaJaNaiJobDirectory(jobId)`，兄弟作业（哪怕此刻正在写）不会被碰到。
 * 刻意**不做**「扫一遍 `jobs/` 删空目录」的遗留清理：并发作业刚 `createDirectory`、
 * 还没写出 `input.argb` 的那个瞬间，它的目录同样是空的；没有可靠的年龄/归属判据时
 * 扫空目录就会删掉活动作业，因此遗留空壳只能靠本作业自己的 finally 收掉。
 *
 * 宿主没有 `removeDirectory` 时保持旧行为（只删文件）；删除失败（已经没了 / 只读）
 * 一律吞掉，不覆盖真正要抛给调用方的错误，也不把路径拼进新的错误消息。
 */
async function discardJobFiles(
  fs: FileSystemApi,
  directory: string,
  paths: readonly string[],
): Promise<void> {
  for (const path of paths) {
    try {
      await fs.delete(path);
    } catch {
      /* 清理是尽力而为；失败不能覆盖真正要抛给调用方的错误 */
    }
  }
  const removeDirectory = (fs as FileSystemApi & RemovableJobDirectoryFs).removeDirectory;
  if (typeof removeDirectory !== 'function') return;
  try {
    await removeDirectory.call(fs, directory);
  } catch {
    /* 目录可能已经不存在（例如上一次清理已成功），不视为作业失败 */
  }
}

/* ── 增强作业 ─────────────────────────────────────────────────────────────────── */

/** 一次增强作业的注入依赖（测试可直接构造，不需要 Capacitor）。 */
export interface MobileMangaJaNaiJobContext {
  readonly fs: FileSystemApi;
  readonly bridge: ReaderMangaModelsMobileBridge;
  /** 默认 `crypto.randomUUID()`；测试注入固定 UUID。 */
  readonly randomId?: () => string;
}

/** 一次增强作业的档位；默认手机档（老的调用点不必改）。 */
export interface MobileMangaJaNaiJobMode {
  readonly mode?: MangaJaNaiNativeMode;
}

function positiveDimension(value: unknown, what: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`MangaJaNai ${what}无效`);
  }
  return value;
}

/**
 * 调完整档桥，并先确认它真的存在。
 *
 * 类型上 `enhanceMangaJaNaiFull` 是必需的，但这个对象来自 `registerPlugin`（运行时
 * 才解析），所以这里仍核一次：缺方法时给出一条说得清的错误（该页按"处理失败"回落
 * 原图、不写缓存），而**不是** `undefined is not a function` 或静默 no-op。
 */
function callFullEnhance(
  bridge: ReaderMangaModelsMobileBridge,
  options: { jobId: string; width: number; height: number; strength: number },
): Promise<{ width: number; height: number }> {
  if (typeof bridge.enhanceMangaJaNaiFull !== 'function') {
    throw new Error('MangaJaNai 完整档增强不可用：当前原生插件没有 enhanceMangaJaNaiFull');
  }
  return bridge.enhanceMangaJaNaiFull(options);
}

/**
 * 跑一次作业：写 `input.argb` → 调桥 → 读 `output.argb` → 无论成败删掉两个文件和
 * 本作业目录。
 *
 * 两档只差**桥方法**（`enhanceMangaJaNaiMobile` / `enhanceMangaJaNaiFull`）：Swift 侧
 * 完整档用的就是同一个 `mangajanai/jobs/<uuid>/{input,output}.argb` 契约与同一个
 * 16_777_216 px 上限（`ReaderMangaModelsPlugin.swift:858-905`），所以尺寸校验、写入、
 * 读回、清理全部共用一份，不做第二套。
 *
 * 失败语义：抛错，**不返回原图**。调用链（`comicPageLoader`）因此把该页判为
 * "处理失败"——只显示原图、不写内存/磁盘缓存，下一次进入自动重试。这正是
 * "原图不能以增强成功的身份进缓存"的落点。
 */
export async function runMobileMangaJaNaiJob(
  context: MobileMangaJaNaiJobContext,
  src: PixImage,
  strength: number,
  options: MobileMangaJaNaiJobMode = {},
): Promise<PixImage> {
  const { fs, bridge } = context;
  const mode: MangaJaNaiNativeMode = options.mode ?? 'MANGAJANAI';
  const width = positiveDimension(src.width, '输入宽度');
  const height = positiveDimension(src.height, '输入高度');
  const pixels = width * height;
  if (src.data.length !== pixels) throw new Error('MangaJaNai 输入位图尺寸不符');
  if (pixels > MANGA_JANAI_MAX_PIXELS) {
    throw new Error(`MangaJaNai 输入过大：${pixels} 像素超过 ${MANGA_JANAI_MAX_PIXELS}`);
  }

  const jobId = (context.randomId ?? randomUuid)();
  const directory = mangaJaNaiJobDirectory(jobId);
  const inputPath = `${directory}/${MANGA_JANAI_INPUT_FILE}`;
  const outputPath = `${directory}/${MANGA_JANAI_OUTPUT_FILE}`;
  try {
    await writePixels(fs, inputPath, src.data);
    await assertFileBytes(fs, inputPath, pixels * 4);
    const request = {
      jobId,
      width,
      height,
      // Kotlin `coerceIn(0, 100) / 100f`：桥两侧只说 0..1。
      strength: normalizeMangaJaNaiStrength(strength),
    };
    const result = mode === 'MANGAJANAI_FULL'
      ? await callFullEnhance(bridge, request)
      : await bridge.enhanceMangaJaNaiMobile(request);
    const resultWidth = positiveDimension(result?.width, '输出宽度');
    const resultHeight = positiveDimension(result?.height, '输出高度');
    const resultPixels = resultWidth * resultHeight;
    if (resultPixels > MANGA_JANAI_MAX_PIXELS) {
      throw new Error(`MangaJaNai 输出过大：${resultPixels} 像素超过 ${MANGA_JANAI_MAX_PIXELS}`);
    }
    const data = await readPixels(fs, outputPath, resultWidth, resultHeight);
    return { width: resultWidth, height: resultHeight, data };
  } finally {
    await discardJobFiles(fs, directory, [inputPath, outputPath]);
  }
}

/** 增强注入缝的构造参数。 */
export interface MobileMangaJaNaiEnhancerOptions {
  /** 必须是 `platform.fs`（iOS `Directory.Data` == `Documents`）。 */
  readonly fs: FileSystemApi;
  /** 默认用共享可用性实例的桥；web 上为 `null`（那时调用会直接抛错）。 */
  readonly bridge?: ReaderMangaJaNaiBridgeOrNull;
  readonly randomId?: () => string;
}

/**
 * `processWithMobileMangaJaNai(src, geo, tone, ops, enhance)` 的第 5 个参数。
 *
 * 只做"已准备好的位图 → 原生增强 → 新位图"，几何/滤镜/锐化由 core 管线负责，
 * 因此这里没有第二套像素内核。桥在首次调用时解析（`Capacitor.isNativePlatform()`
 * 之前可能还没就绪），web 上没有桥就直接抛。
 *
 * `mode` 为 `MANGAJANAI_FULL` 时走 `enhanceMangaJaNaiFull`（模型就绪由
 * `prepareMangaJaNaiFull()` 保证；未就绪时原生报错，这里原样抛，不回落原图）。
 */
export function createMobileMangaJaNaiEnhancer(
  options: MobileMangaJaNaiEnhancerOptions,
): MobileMangaJaNaiEnhancer {
  const { fs, randomId } = options;
  let bridge = options.bridge;
  return async (src, strength, mode = 'MANGAJANAI') => {
    assertMainThread();
    if (bridge === undefined) bridge = resolveBridge();
    if (bridge === null) {
      throw new Error('MangaJaNai 移动端增强不可用：当前宿主没有原生会话');
    }
    return await runMobileMangaJaNaiJob(
      randomId === undefined ? { fs, bridge } : { fs, bridge, randomId },
      src,
      strength,
      { mode },
    );
  };
}

/* ── UUID ─────────────────────────────────────────────────────────────────────── */

/**
 * iOS 17.4 / Safari 16 的 `crypto.randomUUID` 只在安全上下文可用；
 * `capacitor://localhost` 属于安全上下文，但测试宿主不保证，故留一条手搓 v4。
 * 两条都拿不到随机源时**不伪造** id：抛错比让两个作业撞进同一目录安全。
 */
function randomUuid(): string {
  const source = globalThis.crypto;
  if (typeof source?.randomUUID === 'function') return source.randomUUID();
  if (typeof source?.getRandomValues !== 'function') {
    throw new Error('MangaJaNai 无法生成作业标识：宿主缺少随机源');
  }
  const bytes = new Uint8Array(16);
  source.getRandomValues(bytes);
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (value) => value.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
