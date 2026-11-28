import { registerPlugin } from '@capacitor/core';
import { AsyncMutex } from '@core/data/contentMutationGate';
import { tr } from '@core/i18n';
import { ALL_MODELS, MODEL_DIR, MODEL_MAX_BYTES, MODEL_DOWNLOAD_USER_AGENT, assertModelDownloadSizes, httpFailureMessage, incompleteDownloadMessage, progressCallbacks, validateModelDownloadUrl, type ModelSpec } from '@core/mangatranslate/modelManager';
import type { FileSystemApi, HttpClient, HttpStreamResponse } from '@platform/interfaces';
import { base64ToBytes } from './capacitorHttpClient';
import { nonThenablePlugin } from './pluginProxy';

export type MangaModel = 'det' | 'rec' | 'bubble';
export interface ModelTensor { shape: number[]; data: Float32Array }
export interface RecognitionSteps { tokens: number[]; confidence: number[] }

/**
 * 共享模型可用状态的公开快照（Kotlin `TranslateModelManager.DownloadState` 的 iOS 形状）。
 * `checking` = 正在核对原生文件；`idle` = 未下载齐全；`downloading.progress` = 0..1 总体进度
 * （与 `ensureDownloaded` 的进度回调同一来源）；`failed` = 下载/核对失败，等待重试。
 */
export type MangaModelStatus =
  | { kind: 'checking' | 'ready' | 'idle' }
  | { kind: 'downloading'; progress: number }
  | { kind: 'failed'; reason: string };

interface TensorOutput { id: string; tensors: { shape: number[]; size: number }[] }
interface MangaModelsNative {
  status(): Promise<{ files: Record<MangaModel, number> }>;
  commit(options: { model: MangaModel }): Promise<{ size: number }>;
  remove(): Promise<void>;
  infer(options: { model: MangaModel; image: string; validWidth?: number }): Promise<TensorOutput | RecognitionSteps>;
  read(options: { id: string; index: number; offset: number; length: number }): Promise<{ data: string }>;
  release(options: { id?: string; sessions?: boolean }): Promise<void>;
}

const KEYS: readonly MangaModel[] = ['det', 'rec', 'bubble'];
const CHUNK_SIZE = 512 * 1024;
const aborted = (signal?: AbortSignal) => {
  if (signal?.aborted) throw new DOMException('已取消漫画翻译', 'AbortError');
};

const IDLE_STATUS: MangaModelStatus = { kind: 'idle' };
const CHECKING_STATUS: MangaModelStatus = { kind: 'checking' };
const READY_STATUS: MangaModelStatus = { kind: 'ready' };

const failed = (error: unknown): MangaModelStatus => ({
  kind: 'failed',
  reason: error instanceof Error ? error.message : String(error),
});

/** 进度永远落回 0..1 的有限数：坏回调/坏响应不能把 UI 推到 `NaN%`。 */
const downloading = (progress: number): MangaModelStatus => ({
  kind: 'downloading',
  progress: Number.isFinite(progress) ? Math.min(Math.max(progress, 0), 1) : 0,
});

/** 快照必须按值复用（`useSyncExternalStore` 的 getSnapshot 不能每次返回新对象）。 */
function sameStatus(left: MangaModelStatus, right: MangaModelStatus): boolean {
  if (left.kind !== right.kind) return false;
  if (left.kind === 'failed' && right.kind === 'failed') return left.reason === right.reason;
  if (left.kind !== 'downloading' || right.kind !== 'downloading') return true;
  return left.progress === right.progress;
}

export class NativeMangaModels {
  private readonly operations = new AsyncMutex();
  private readonly inference = new AsyncMutex();
  private files: Record<MangaModel, number> = { det: 0, rec: 0, bubble: 0 };
  private pending: Promise<string | null> | undefined;
  /** 进度观察者 → 订阅计数（同一回调被并发 `ensureDownloaded` 复用时不会被提前摘掉）。 */
  private readonly observers = new Map<(fraction: number) => void, number>();
  private readonly statusListeners = new Set<() => void>();
  private status: MangaModelStatus = IDLE_STATUS;
  /**
   * 每次「接管模型状态」的操作（refresh / 下载 / remove）取一个序号；只有持有当前序号的
   * 操作才能改快照，避免一次迟到的进度/失败回报把更新的状态覆盖成旧值。
   */
  private epoch = 0;

  constructor(
    private readonly fs: FileSystemApi,
    private readonly http: HttpClient,
    private readonly native: MangaModelsNative = nonThenablePlugin(registerPlugin<MangaModelsNative>('ReaderMangaModels')),
  ) {}

  get ready(): boolean { return KEYS.every((key) => this.files[key] > 0); }
  get totalBytes(): number { return KEYS.reduce((total, key) => total + this.files[key], 0); }

  /** 当前共享状态（同一状态返回同一对象，可直接喂给 `useSyncExternalStore`）。 */
  statusSnapshot(): MangaModelStatus { return this.status; }

  /** 订阅状态变化；返回幂等的取消订阅函数。 */
  subscribeStatus(listener: () => void): () => void {
    this.statusListeners.add(listener);
    return () => { this.statusListeners.delete(listener); };
  }

  refresh(): Promise<boolean> {
    return this.operations.withLock(async () => {
      const epoch = this.claim();
      const previous = this.status;
      this.publishStatus(CHECKING_STATUS, epoch);
      try {
        this.files = (await this.native.status()).files;
      } catch (error) {
        this.publishStatus(failed(error), epoch);
        throw error;
      }
      const ready = this.ready;
      this.publishStatus(ready ? READY_STATUS : previous.kind === 'failed' ? previous : IDLE_STATUS, epoch);
      return ready;
    });
  }

  ensureDownloaded(onProgress: (fraction: number) => void = () => {}): Promise<string | null> {
    this.observers.set(onProgress, (this.observers.get(onProgress) ?? 0) + 1);
    const task = this.pending ?? this.beginDownload();
    return task.finally(() => {
      const count = (this.observers.get(onProgress) ?? 1) - 1;
      if (count > 0) this.observers.set(onProgress, count);
      else this.observers.delete(onProgress);
    });
  }

  private beginDownload(): Promise<string | null> {
    const task = this.operations.withLock(async () => {
      const epoch = this.claim();
      try {
        if (!await this.downloadMissing(epoch)) throw new Error(tr('OCR 模型未就绪，请到翻译设置检查下载'));
        this.publishStatus(READY_STATUS, epoch);
        return null;
      } catch (error) {
        this.publishStatus(failed(error), epoch);
        throw error;
      }
    }).catch((error: unknown) => error instanceof Error ? error.message : String(error));
    const settled = task.finally(() => { this.pending = undefined; });
    this.pending = settled;
    return settled;
  }

  private async downloadMissing(epoch: number): Promise<boolean> {
    this.publishStatus(CHECKING_STATUS, epoch);
    this.files = (await this.native.status()).files;
    // 全部已就位时不闪一下 `downloading`：直接报 ready（仍按老行为给观察者 1）。
    if (this.ready) {
      this.report(1);
      return true;
    }
    let done = 0;
    this.publishStatus(downloading(0), epoch);
    for (const [index, key] of KEYS.entries()) {
      const spec = ALL_MODELS[index]!;
      const progress = progressCallbacks(done, spec);
      if (!this.files[key]) this.files[key] = await this.download(key, spec, (p) => {
        const fraction = progress.during(p);
        this.publishStatus(downloading(fraction), epoch);
        this.report(fraction);
      });
      done += this.files[key];
      const fraction = progress.after(done);
      this.publishStatus(downloading(fraction), epoch);
      this.report(fraction);
    }
    this.report(1);
    return this.ready;
  }

  private async download(key: MangaModel, spec: ModelSpec, progress: (fraction: number) => void): Promise<number> {
    const consume = this.http.consume, append = this.fs.appendFile;
    if (!consume || !append) throw new Error('无法写入翻译模型');
    const path = MODEL_DIR + '/' + spec.fileName + '.part';
    let lastError = '';
    for (const raw of spec.urls) {
      try {
        const url = validateModelDownloadUrl(raw);
        await this.fs.writeFile(path, new Uint8Array());
        const write = async (response: HttpStreamResponse) => {
          validateModelDownloadUrl(response.url);
          if (response.status !== 200) throw new Error(httpFailureMessage(response.status, url));
          if (response.size < spec.minBytes) throw new Error(incompleteDownloadMessage(spec, response.size));
          let written = 0, lastReport = 0;
          for await (const chunk of response.chunks) {
            if (written + chunk.length > response.size) throw new Error('模型文件过大');
            await append.call(this.fs, path, chunk);
            written += chunk.length;
            if (Date.now() - lastReport > 150) { lastReport = Date.now(); progress(written / response.size); }
          }
          assertModelDownloadSizes(response.size, written);
        };
        await consume.call(this.http, { url, timeoutMs: 120_000, maxResponseBytes: MODEL_MAX_BYTES,
          headers: { 'User-Agent': MODEL_DOWNLOAD_USER_AGENT } }, write);
        return (await this.native.commit({ model: key })).size;
      } catch (error) { lastError = error instanceof Error ? error.message : String(error); }
      finally { if (await this.fs.exists(path).catch(() => false)) await this.fs.delete(path).catch(() => {}); }
    }
    throw new Error(spec.label + '下载失败：' + lastError);
  }

  async remove(): Promise<void> {
    await this.operations.withLock(() => this.inference.withLock(async () => {
      const epoch = this.claim();
      // 删除失败 ≠ 下载失败，而且 `remove` 可能只删掉一部分：不编造新快照、不通知，
      // 保留上一次已知状态，错误照常抛给调用方。
      await this.native.remove();
      this.files = { det: 0, rec: 0, bubble: 0 };
      this.publishStatus(IDLE_STATUS, epoch);
    }));
  }

  async closeSessions(): Promise<void> {
    await this.inference.withLock(() => this.native.release({ sessions: true }));
  }

  run(model: 'rec', image: string, signal?: AbortSignal, validWidth?: number): Promise<RecognitionSteps>;
  run(model: 'det' | 'bubble', image: string, signal?: AbortSignal): Promise<ModelTensor[]>;
  run(model: MangaModel, image: string, signal?: AbortSignal, validWidth?: number): Promise<RecognitionSteps | ModelTensor[]> {
    return this.inference.withLock(async () => {
      aborted(signal);
      const result = await this.native.infer({ model, image, ...(validWidth === undefined ? {} : { validWidth }) });
      if ('tokens' in result) { aborted(signal); return result; }
      try {
        const output: ModelTensor[] = [];
        for (const [index, tensor] of result.tensors.entries()) {
          if (!tensor.shape.every((size) => Number.isSafeInteger(size) && size > 0) || tensor.size <= 0 ||
            tensor.size > 32 * 1024 * 1024 || tensor.shape.reduce((a, b) => a * b, 4) !== tensor.size) throw new Error('翻译推理结果尺寸无效');
          const bytes = new Uint8Array(tensor.size);
          for (let offset = 0; offset < tensor.size; offset += CHUNK_SIZE) {
            aborted(signal);
            const length = Math.min(CHUNK_SIZE, tensor.size - offset);
            const chunk = base64ToBytes((await this.native.read({ id: result.id, index, offset, length })).data);
            if (chunk.length !== length) throw new Error('翻译推理结果不完整');
            bytes.set(chunk, offset);
          }
          output.push({ shape: tensor.shape, data: new Float32Array(bytes.buffer) });
        }
        aborted(signal);
        return output;
      } finally { await this.native.release({ id: result.id }); }
    });
  }

  private claim(): number {
    this.epoch += 1;
    return this.epoch;
  }

  /**
   * 只在状态真的变了（且本操作仍持有最新 epoch）时替换快照并通知。
   * 监听者抛错一律吞掉：观察者写坏了不能把一次正常下载变成失败。
   */
  private publishStatus(next: MangaModelStatus, epoch: number): void {
    if (epoch !== this.epoch || sameStatus(this.status, next)) return;
    this.status = next;
    for (const listener of [...this.statusListeners]) {
      if (!this.statusListeners.has(listener)) continue;
      try { listener(); } catch { /* 订阅方的异常不能冒泡进下载/删除流程 */ }
    }
  }

  /** 逐帧进度回调：快照已经先更新，迟到的观察者可直接读 `statusSnapshot()` 拿到同一进度。 */
  private report(fraction: number): void {
    for (const observer of [...this.observers.keys()]) {
      if (!this.observers.has(observer)) continue;
      try { observer(fraction); } catch { /* 回调抛错不能中断本次下载 */ }
    }
  }
}
