// @vitest-environment jsdom
/**
 * mangaJaNaiWorkerTransport.test.ts — worker ⇄ 主线程「合成传输」钉子。
 *
 * 现场：`processor.worker.ts` 是唯一把 core 管线接到原生桥的地方，而两档原生增强
 * （`MANGAJANAI` / `MANGAJANAI_FULL`）只能由主线程的 Capacitor 桥执行。于是它把
 * 已准备好的位图 + 档位 + 强度打成一条 `'enhance'` 消息发给主线程，等
 * `'enhanced'` / `'enhanceFailed'` 回来。
 *
 * 本文件不碰真实 worker（`processor.ts` 的 `?worker&inline`）、不碰 Capacitor、不下载
 * 任何东西：直接 import worker 模块，替换 `self.postMessage` 作**合成传输**，
 * 喂一条 `'process'` 消息进去，然后断言：
 *
 *   ① 两档发出的是**同一条** `'enhance'` 消息，只有 `mode` 不同；
 *   ② 强度和「已准备位图」是 core 管线算出来的那份（几何 + LUT + 色矩阵）；
 *   ③ 主线程回 `'enhanced'` → 结果按常规锐化收尾并回 `'done'`；
 *   ④ 主线程回 `'enhanceFailed'` → 回 `'done'+error`，绝不把原图当增强结果；
 *   ⑤ 普通档位（OFF/CAS…）**完全**不发 `'enhance'`，仍在 worker 内算完。
 *
 * 覆盖不到：真实跨线程结构化克隆（`postMessage` 被打桩）与真实推理。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  DEFAULT_GEOMETRY,
  DEFAULT_TONING,
  process,
  type Geometry,
  type Toning,
} from '@core/comic/comicImagePipeline';
import type { PixImage } from '@core/comic/comicPixOps';
import type { RasterEnhanceRequest, RasterInbound } from '@platform/raster/processor.worker';
import { referencePixOps, solidBitmap } from '../port/comic/helpers/pixCodec';

/** 80×80 黑白横条：LUT / 色矩阵 / 锐化都会真实改像素。 */
function page(): PixImage {
  return solidBitmap(80, 80, 0xff000000, (x, y) =>
    y % 8 < 4 ? 0xfff0f0f0 : x % 7 === 0 ? 0xff204060 : 0xff101010,
  );
}

const ops = referencePixOps();

const CROP_HALF: Geometry = { ...DEFAULT_GEOMETRY, manualCrop: [0.5, 0.5, 1, 1] };

type Outbound = RasterEnhanceRequest | { kind: 'done'; id: number; result?: PixImage; error?: string };

/** 合成传输：记录 worker 发出的每条消息，替身不复制像素。 */
interface Transport {
  readonly sent: Outbound[];
  /** 最近一条 `'enhance'`（没有就是 `null`）。 */
  enhance(): RasterEnhanceRequest | null;
  /** 主线程把增强结果送回 worker，并等管线跑完。 */
  deliver(image: PixImage): Promise<void>;
  /** 主线程回报增强失败，并等管线跑完。 */
  fail(message: string): Promise<void>;
  /** 等到 `'done'` 出现并返回它。 */
  done(): Promise<{ id: number; result?: PixImage; error?: string }>;
}

let restorePostMessage: (() => void) | null = null;

function installTransport(): Transport {
  const sent: Outbound[] = [];
  const original = self.postMessage;
  // worker 模块在调用点动态读 `self.postMessage`，替换即等于换掉传输通道。
  (self as unknown as { postMessage: (message: Outbound) => void }).postMessage = (message) => {
    sent.push(message);
  };
  restorePostMessage = () => {
    (self as unknown as { postMessage: typeof original }).postMessage = original;
  };
  const enhance = (): RasterEnhanceRequest | null => {
    for (let index = sent.length - 1; index >= 0; index -= 1) {
      const message = sent[index]!;
      if (message.kind === 'enhance') return message;
    }
    return null;
  };
  const done = async (): Promise<{ id: number; result?: PixImage; error?: string }> => {
    for (let attempt = 0; attempt < 500; attempt += 1) {
      for (const message of sent) {
        if (message.kind === 'done') return message;
      }
      await new Promise((resolve) => setTimeout(resolve, 1));
    }
    throw new Error('worker 没有回 done');
  };
  const post = (message: RasterInbound): void => {
    const handler = self.onmessage as unknown as ((event: { data: RasterInbound }) => void) | null;
    if (handler === null) throw new Error('worker 没有装 onmessage');
    handler({ data: message });
  };
  return {
    sent,
    enhance,
    async deliver(image) {
      const request = enhance();
      if (request === null) throw new Error('worker 没有请求增强');
      post({ kind: 'enhanced', request: request.request, image });
    },
    async fail(message) {
      const request = enhance();
      if (request === null) throw new Error('worker 没有请求增强');
      post({ kind: 'enhanceFailed', request: request.request, message });
    },
    done,
  };
}

/** 发一条管线请求（worker 的 `run()` 是异步的，结果从 `sent` 里等）。 */
function request(transport: Transport, tone: Toning): void {
  (self.onmessage as unknown as (event: { data: RasterInbound }) => void)({
    data: { kind: 'process', id: 7, image: page(), geometry: CROP_HALF, tone },
  });
  void transport;
}

const enhanceTone: Toning = {
  ...DEFAULT_TONING,
  brightness: 30,
  saturation: 50,
  sharpen: 40,
  enhanceMode: 'MANGAJANAI',
  enhanceStrength: 75,
};

beforeEach(async () => {
  // worker 模块顶层装 `self.onmessage`；只 import 一次即可。
  await import('@platform/raster/processor.worker');
});

afterEach(() => {
  restorePostMessage?.();
  restorePostMessage = null;
});

describe('worker 合成传输：两档原生增强只差 mode', () => {
  it('MANGAJANAI：发一条 enhance（mode=MANGAJANAI、强度 0.75、已准备位图）', async () => {
    const transport = installTransport();
    request(transport, enhanceTone);

    const message = await (async () => {
      for (let attempt = 0; attempt < 500 && transport.enhance() === null; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 1));
      }
      return transport.enhance();
    })();

    expect(message).not.toBeNull();
    expect(message!.id).toBe(7);
    expect(message!.mode).toBe('MANGAJANAI');
    expect(message!.strength).toBe(0.75);
    // 增强拿到的是裁边后的图（几何已在 worker 里做完）
    expect([message!.image.width, message!.image.height]).toEqual([40, 40]);
    expect(message!.image).not.toBe(page());
  });

  it('MANGAJANAI_FULL：同一条消息形状，只有 mode 不同', async () => {
    const transport = installTransport();
    request(transport, { ...enhanceTone, enhanceMode: 'MANGAJANAI_FULL' });

    for (let attempt = 0; attempt < 500 && transport.enhance() === null; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 1));
    }
    const message = transport.enhance();

    expect(message).not.toBeNull();
    expect(message!.mode).toBe('MANGAJANAI_FULL');
    expect(message!.strength).toBe(0.75);
    expect([message!.image.width, message!.image.height]).toEqual([40, 40]);
  });

  it('增强结果回到 worker 后按常规锐化收尾并回 done', async () => {
    const transport = installTransport();
    request(transport, enhanceTone);

    for (let attempt = 0; attempt < 500 && transport.enhance() === null; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 1));
    }
    const prepared = transport.enhance()!.image;
    const marker = solidBitmap(prepared.width, prepared.height, 0xff336699, (x, y) =>
      y < prepared.height / 2 ? 0xffeeeeee : x % 5 === 0 ? 0xff112233 : 0xff884422,
    );
    await transport.deliver(marker);

    const response = await transport.done();
    expect(response.id).toBe(7);
    expect(response.error).toBeUndefined();
    // 收尾就是同步 process 的 4d 段：clamp(40,0,100)/100 的常规锐化
    const expected = process(
      marker,
      DEFAULT_GEOMETRY,
      { ...DEFAULT_TONING, sharpen: 40 },
      ops,
    );
    expect([...response.result!.data]).toEqual([...expected.data]);
  });

  it('enhanceFailed → done+error（原图不得冒充已增强）', async () => {
    const transport = installTransport();
    request(transport, { ...enhanceTone, enhanceMode: 'MANGAJANAI_FULL' });

    for (let attempt = 0; attempt < 500 && transport.enhance() === null; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 1));
    }
    await transport.fail('MangaJaNai 完整模型未安装');

    const response = await transport.done();
    expect(response.error).toBe('MangaJaNai 完整模型未安装');
    expect(response.result).toBeUndefined();
  });

  it('普通档位（OFF）完全不发 enhance，结果与同步 process 逐位相同', async () => {
    const transport = installTransport();
    const tone: Toning = { ...enhanceTone, enhanceMode: 'OFF' };
    request(transport, tone);

    const response = await transport.done();
    expect(transport.enhance()).toBeNull();
    expect(transport.sent.filter((message) => message.kind === 'enhance')).toEqual([]);
    expect(response.error).toBeUndefined();
    expect([...response.result!.data]).toEqual([...process(page(), CROP_HALF, tone, ops).data]);
  });
});
