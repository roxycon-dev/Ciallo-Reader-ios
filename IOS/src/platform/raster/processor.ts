/**
 * processor.ts — `RasterProcessor`：CPU 增强的 worker 前端。
 *
 * 一次 `process` = 一次 worker 往返，worker 内部跑 core 的异步入口
 * `processWithMobileMangaJaNai`。`MANGAJANAI` / `MANGAJANAI_FULL` 档需要原生增强时，
 * worker 会把已准备好的位图**转回主线程**，由这里调用注入的 `enhance`（原生桥只在主线程
 * 可用，见 `processor.worker.ts` 的说明），再把结果送回去继续做常规锐化。
 *
 * 档位判别只有一处：worker 发来的 `message.mode`。主线程据此在同一条作业路径上调用
 * `enhanceMangaJaNaiMobile` 或 `enhanceMangaJaNaiFull`（`mangaJaNaiNative` 内部按 mode
 * 选桥方法），这里不解析任何像素。
 *
 * 所以本文件是「桥只在主线程」的第二道保证：它 import 的 ios-native 只有一个
 * **类型**，运行时不会把 Capacitor 拉进 worker 侧的打包单元。
 */
import type { Geometry, Toning } from '@core/comic/comicImagePipeline';
import type { PixImage } from '@core/comic/comicPixOps';
import type { MobileMangaJaNaiEnhancer } from '@platform/ios-native/mangaJaNaiNative';
import type { RasterInbound, RasterOutbound, RasterRequest, RasterResponse } from './processor.worker';
import ProcessingWorker from './processor.worker.ts?worker&inline';

/**
 * 单页处理预算。含一次 `MANGAJANAI` 原生增强（写文件 + 推理 + 读文件），
 * 1400px 级工作平面在 A 系芯片上是数秒量级；60 s 只用于兜住"卡死"，
 * 不是性能目标。超时即终止 worker，该页走"处理失败 → 显示原图、不缓存"。
 *
 * 原生推理本身有独立预算（`mangaJaNaiFullModel` 的下载/超时、插件侧会话），所以
 * 一次 `enhance` 在途时会**暂停**这个计时器，返回后再重新起算（见 `PendingPage.disarm`）。
 */
const PROCESS_TIMEOUT_MS = 60_000;

interface PendingPage {
  readonly arm: () => void;
  readonly disarm: () => void;
  readonly finish: () => void;
  readonly resolve: (image: PixImage) => void;
  readonly reject: (error: Error) => void;
}

/** CPU enhancement never occupies the UI thread. One page at a time bounds memory. */
export class RasterProcessor {
  private worker: Worker | null = null;
  private sequence = 0;
  private queue: Promise<unknown> = Promise.resolve();
  private cancel: ((reason: Error) => void) | null = null;
  private closed = false;
  /** 当前在途页的增强缝（`null` = 未注入；该档随后由 worker 抛错并回落原图）。 */
  private enhance: MobileMangaJaNaiEnhancer | null = null;

  /**
   * @param enhanceFor 取当前增强缝。用函数而不是实例，是因为原生桥要等到
   *   `getPlatform()` 之后才存在，且装配顺序不该由 `RasterProcessor` 决定。
   */
  constructor(private readonly enhanceFor: (() => MobileMangaJaNaiEnhancer | null) | null = null) {}

  process(image: PixImage, geometry: Geometry, tone: Toning): Promise<PixImage> {
    const run = this.queue.catch(() => {}).then(() => new Promise<PixImage>((resolve, reject) => {
      if (this.closed) { reject(new Error('图像处理已关闭')); return; }
      const worker = this.worker ??= new ProcessingWorker();
      const id = ++this.sequence;
      let timer: ReturnType<typeof setTimeout> | null = null;
      const finish = (): void => {
        if (timer !== null) clearTimeout(timer);
        timer = null;
        this.cancel = null;
        this.enhance = null;
      };
      const arm = (): void => {
        if (timer !== null) clearTimeout(timer);
        timer = setTimeout(() => {
          finish();
          this.release();
          reject(new Error('图像处理超时，请降低增强档位'));
        }, PROCESS_TIMEOUT_MS);
      };
      const disarm = (): void => {
        if (timer !== null) clearTimeout(timer);
        timer = null;
      };
      const state: PendingPage = { arm, disarm, finish, resolve, reject };
      this.cancel = (error) => { finish(); reject(error); };
      this.enhance = this.enhanceFor?.() ?? null;
      worker.onerror = (event) => { finish(); this.release(); reject(new Error(event.message)); };
      worker.onmessage = (event: MessageEvent<RasterOutbound>) => {
        void this.receive(worker, id, event.data, state);
      };
      arm();
      const request: RasterRequest = { kind: 'process', id, image, geometry, tone };
      // 输入**不转移**：`ComicPageLoader` 在管线失败时要拿这一份 `raw` 回落显示原图，
      // 转移 buffer 会把它变成 detached 的空壳（读了就是 0 宽度）。结构克隆即可。
      worker.postMessage(request);
    }));
    this.queue = run;
    return run;
  }

  /**
   * 处理一条 worker 消息。原生增强请回主线程时：在这里跑 `enhance`，把位图送回
   * worker 继续管线；失败则回一条 `enhanceFailed`，让 worker 侧的
   * `processWithMobileMangaJaNai` 以真正的异常结束（不把原图当增强结果）。
   */
  private async receive(
    worker: Worker,
    id: number,
    message: RasterOutbound,
    state: PendingPage,
  ): Promise<void> {
    if (message.kind === 'enhance') {
      if (message.id !== id) return;
      const request = message.request;
      const enhance = this.enhance;
      // 推理是数秒级（完整档更长，首片还要准备会话）：这段时间里不按 CPU 预算判死，
      // 返回后再重新起算，否则 60 s 会被推理本身吃掉。
      state.disarm();
      try {
        if (enhance === null) throw new Error('MangaJaNai 移动端增强不可用：当前宿主没有原生会话');
        const enhanced = await enhance(message.image, message.strength, message.mode);
        const result: RasterInbound = { kind: 'enhanced', request, image: enhanced };
        worker.postMessage(result, { transfer: [enhanced.data.buffer] });
      } catch (error) {
        const failure: RasterInbound = {
          kind: 'enhanceFailed',
          request,
          message: error instanceof Error ? error.message : 'MangaJaNai 增强失败',
        };
        worker.postMessage(failure);
      }
      state.arm();
      return;
    }
    const response: RasterResponse = message;
    if (response.id !== id) return;
    state.finish();
    if (response.result !== undefined) state.resolve(response.result);
    else state.reject(new Error(response.error ?? '图像处理失败'));
  }

  release(): void {
    this.worker?.terminate();
    this.worker = null;
    this.cancel?.(new Error('图像处理已取消'));
    this.cancel = null;
    this.enhance = null;
  }
  close(): void { this.closed = true; this.release(); }
}
