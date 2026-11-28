// @vitest-environment jsdom
/**
 * nativeMangaJaNaiProcessorRouting.test.ts —— `RasterProcessor`（`processor.ts`）是档位判别的**唯一**
 * 中间环节，此前没有任何测试触达它。
 *
 * 端到端链路（本文件负责中间那一段）：
 *
 *   processor.worker.ts   ──'enhance'{ mode }──▶   processor.ts   ──enhance(img, strength, mode)──▶
 *   （core 管线 + mode）                            （主线程，唯一能调桥的地方）        mangaJaNaiNative.ts
 *                                                                                        └─ enhanceMangaJaNaiMobile / Full
 *
 * `mangaJaNaiWorkerTransport.test.ts` 已经钉住 worker 那一侧的**消息形状**（两条档位只差
 * `mode`）；`mobileMangaJaNaiBridge.test.ts` 钉住作业层**选哪个桥方法**。中间这一段
 * 从来没有被跑过，而它恰好有三处会静默出错的地方：
 *
 *   ① `this.enhance` 是**每次 `process()` 时**取的（装配可能晚于构造），取到 `null` 时必须
 *      回 `enhanceFailed`，不能假装成功；
 *   ② 原生推理是数秒级，计时器必须 `disarm()` 并在返回后 `arm()` —— 少了 disarm，一次
 *      5 秒的推理会被 60 s 超时以外的预算误杀；少了 arm，超时保护就永久失效；
 *   ③ 失败必须是**真正的异常**（`enhanceFailed` → worker 抛 → `done+error`），不能把原图
 *      当成功回给 worker（那会让加载器把它当增强结果写进内存缓存）。
 *
 * 不碰真实 worker（`?worker&inline` 被打桩）、不碰 Capacitor、不下载任何模型。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Geometry, Toning } from '@core/comic/comicImagePipeline';
import { DEFAULT_GEOMETRY, DEFAULT_TONING } from '@core/comic/comicImagePipeline';
import type { PixImage } from '@core/comic/comicPixOps';
import type { MobileMangaJaNaiEnhancer } from '@platform/ios-native/mangaJaNaiNative';
import type { RasterInbound, RasterOutbound } from '@platform/raster/processor.worker';
import { RasterProcessor } from '@platform/raster/processor';

/* ── 打桩 worker：把「worker 侧 core 管线」换成本文件脚本化的消息 ───────────────── */

interface Scripted {
  /** worker 接下来要发给主线程的消息（按序消费）。 */
  readonly outbound: RasterOutbound[];
  readonly posted: RasterInbound[];
  terminated: boolean;
  onmessage: ((event: { data: RasterOutbound }) => void) | null;
  onerror: ((event: { message: string }) => void) | null;
  deliver(message: RasterOutbound): void;
}

const mocked = vi.hoisted(() => ({ workers: [] as unknown[], processCount: 0 }));

vi.mock('@platform/raster/processor.worker.ts?worker&inline', () => ({
  default: class {
    posted: RasterInbound[] = [];
    terminated = false;
    onmessage: ((event: { data: RasterOutbound }) => void) | null = null;
    onerror: ((event: { message: string }) => void) | null = null;
    readonly script: RasterOutbound[] = [];
    constructor() {
      mocked.workers.push(this);
    }
    postMessage(message: RasterInbound) {
      this.posted.push(message);
      if (message.kind === 'process') mocked.processCount += 1;
      // 'process' 之后由用例脚本决定 worker 发什么；'enhanced'/'enhanceFailed' 之后
      // 立刻按真实 worker 的语义收尾（成功 → done+result，失败 → done+error）。
      // `id` 必须回填本次 'process' 的 id，否则 `RasterProcessor.receive` 会把它当成
      // 别的页的消息丢掉（这正是 `response.id !== id` 那道守卫）。
      // 取**最后一条** 'process' 的 id：同一个 worker 连跑两页时 `find` 会一直回填第一页
      // 的 id，第二页的响应被 `response.id !== id` 守卫丢掉，测试只会等成超时。
      const processIds = this.posted.filter((m) => m.kind === 'process').map((m) => m.id);
      const id = processIds[processIds.length - 1];
      if (message.kind === 'enhanced') {
        this.onmessage?.({ data: { kind: 'done', id: id ?? 0, result: message.image } });
      } else if (message.kind === 'enhanceFailed') {
        this.onmessage?.({ data: { kind: 'done', id: id ?? 0, error: message.message } });
      }
    }
    terminate() {
      this.terminated = true;
    }
    deliver(message: RasterOutbound) {
      this.onmessage?.({ data: message });
    }
  },
}));

function workerAt(index = 0): Scripted {
  return mocked.workers[index] as unknown as Scripted;
}

function page(width = 4, height = 2): PixImage {
  const data = new Uint32Array(width * height);
  for (let i = 0; i < data.length; i += 1) data[i] = (0xff000000 | (i * 0x010305)) >>> 0;
  return { width, height, data };
}

const tone = (overrides: Partial<Toning> = {}): Toning => ({
  ...DEFAULT_TONING,
  enhanceMode: 'MANGAJANAI',
  enhanceStrength: 75,
  ...overrides,
});

const geometry: Geometry = DEFAULT_GEOMETRY;

/**
 * 起一次 `process()` 并把桩 worker 交出来。
 *
 * worker 是在 `process()` 的排队链里建的（`queue.catch().then(...)`），所以不是同步的；
 * 用一个宏任务让整条微任务链跑完，而不是数 `Promise.resolve()` 的次数。
 */
async function start(
  processor: RasterProcessor,
  tone: Toning,
): Promise<{ pending: Promise<PixImage>; worker: Scripted }> {
  const baseline = mocked.processCount;
  const pending = processor.process(page(), geometry, tone);
  for (let attempt = 0; attempt < 200 && mocked.workers.length === 0; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  // 取**最新**那个 worker：同一个 processor 连跑两次时会复用（或新建）实例，
  // 固定拿 [0] 会把第二轮的消息投给上一轮的 worker。
  const worker = workerAt(mocked.workers.length - 1);
  if (worker === undefined) throw new Error('RasterProcessor 没有起 worker');
  // worker 复用 ⇒ 判据是「发出了一条**新的** process」，不能看「存在过一条」。
  for (let attempt = 0; attempt < 200 && mocked.processCount <= baseline; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  expect(mocked.processCount).toBeGreaterThan(baseline);
  return { pending, worker };
}

beforeEach(() => {
  mocked.workers.splice(0);
});

afterEach(() => {
  mocked.workers.splice(0);
});

describe('RasterProcessor：mode 原样透传到注入的增强缝', () => {
  it('MANGAJANAI / MANGAJANAI_FULL 落到同一个 enhance 调用，只有第三个实参不同', async () => {
    const calls: Array<{ image: PixImage; strength: number; mode: string }> = [];
    const enhancer: MobileMangaJaNaiEnhancer = async (image, strength, mode = 'MANGAJANAI') => {
      calls.push({ image, strength, mode });
      return { width: image.width, height: image.height, data: image.data.slice() };
    };
    const processor = new RasterProcessor(() => enhancer);

    for (const mode of ['MANGAJANAI', 'MANGAJANAI_FULL'] as const) {
      const { pending, worker } = await start(processor, tone({ enhanceMode: mode }));
      const prepared = page(2, 2);
      // worker 是复用的，第二次的 `id` 已经递增 —— 必须回填真实的 `process` id，
      // 否则 `receive` 的 `message.id !== id` 守卫会把它丢掉（旧用例硬编码 1 只在第一轮成立）。
      const processIds = worker.posted.filter((message) => message.kind === 'process').map((message) => message.id);
      const id = processIds[processIds.length - 1]!;
      worker.deliver({ kind: 'enhance', id, request: 1, image: prepared, strength: 0.75, mode });
      await pending;
    }

    expect(calls.map((call) => call.mode)).toEqual(['MANGAJANAI', 'MANGAJANAI_FULL']);
    expect(calls.map((call) => call.strength)).toEqual([0.75, 0.75]);
    // 增强拿到的是 worker 送过来的那份"已准备位图"，主线程不重新计算任何像素。
    expect(calls[0]!.image.width).toBe(2);
    expect(mocked.workers.every((worker) => !(worker as Scripted).terminated)).toBe(true);
  });

  it('结果按 worker 的 request 号回填，并转移增强位图（不回灌原图）', async () => {
    const enhanced = page(3, 3);
    const processor = new RasterProcessor(() => async () => enhanced);
    const { pending, worker } = await start(processor, tone());
    worker.deliver({ kind: 'enhance', id: 1, request: 42, image: page(), strength: 0.5, mode: 'MANGAJANAI' });
    await pending;

    const reply = worker.posted.find((message) => message.kind === 'enhanced');
    expect(reply).toMatchObject({ kind: 'enhanced', request: 42 });
    expect((reply as { image: PixImage }).image).toBe(enhanced);
  });
});

describe('RasterProcessor：失败是真正的异常，不是原图', () => {
  it('增强缝抛错 → 回 enhanceFailed（带原生那条文案），管线以 error 结束', async () => {
    const processor = new RasterProcessor(() => async () => {
      throw new Error('MangaJaNai 模型缺失或校验失败');
    });
    const { pending, worker } = await start(processor, tone({ enhanceMode: 'MANGAJANAI_FULL' }));
    worker.deliver({ kind: 'enhance', id: 1, request: 7, image: page(), strength: 0.6, mode: 'MANGAJANAI_FULL' });

    await expect(pending).rejects.toThrow('MangaJaNai 模型缺失或校验失败');
    const failure = worker.posted.find((message) => message.kind === 'enhanceFailed');
    expect(failure).toMatchObject({ kind: 'enhanceFailed', request: 7 });
    // 没有任何 'enhanced'：原图不会以"已增强"的身份回到 worker。
    expect(worker.posted.some((message) => message.kind === 'enhanced')).toBe(false);
  });

  it('没有注入增强缝（web / 未装配）→ 同一条诚实失败，不静默成功', async () => {
    const processor = new RasterProcessor(null);
    const { pending, worker } = await start(processor, tone());
    worker.deliver({ kind: 'enhance', id: 1, request: 1, image: page(), strength: 0.5, mode: 'MANGAJANAI' });

    await expect(pending).rejects.toThrow('MangaJaNai 移动端增强不可用');
    const failure = worker.posted.find((message) => message.kind === 'enhanceFailed');
    expect(failure).toMatchObject({ kind: 'enhanceFailed', request: 1 });
    expect(worker.posted.some((message) => message.kind === 'enhanced')).toBe(false);
  });

  it('增强缝默认取「当前」的装配（构造之后才就绪也能拿到）', async () => {
    let current: MobileMangaJaNaiEnhancer | null = null;
    const processor = new RasterProcessor(() => current);
    const enhanced = page(2, 2);
    // 构造时还没有；process() 之前装配好 —— 与 `createAppComicLoader` 的时序一致。
    current = async () => enhanced;

    const { pending, worker } = await start(processor, tone());
    worker.deliver({ kind: 'enhance', id: 1, request: 1, image: page(), strength: 0.5, mode: 'MANGAJANAI' });
    await expect(pending).resolves.toBe(enhanced);
  });
});
