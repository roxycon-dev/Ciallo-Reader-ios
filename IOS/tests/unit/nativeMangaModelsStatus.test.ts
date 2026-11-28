import { describe, expect, it } from 'vitest';
import { totalMinBytes } from '@core/mangatranslate/modelManager';
import type { FileSystemApi, HttpClient, HttpRequest, HttpResponse, HttpStreamResponse } from '@platform/interfaces';
import { NativeMangaModels, type MangaModel, type MangaModelStatus } from '@platform/ios-native/nativeMangaModels';

/**
 * `NativeMangaModels` 的共享状态快照 / 订阅（Android 1.6.9 `TranslateModelManager.kt`
 * :97-99 的 `MutableStateFlow<DownloadState>` 形状）。
 *
 * 全部端口都是假的：内存 FS（只记长度，不存字节）、脚本化 HTTP、假 native 插件。
 * 不联网、不加载 ONNX、不发真实请求。
 */

const DIR = 'manga_translate_models';
const FILE: Record<MangaModel, string> = {
  det: 'ppocr_det.onnx',
  rec: 'ppocr_rec.onnx',
  bubble: 'mt_yolo_bubble.onnx',
};

const TOTAL_MIN = totalMinBytes();
/** 1_000_000 / 32_000_000 —— det 首个分片后的总体进度，用于逐位断言。 */
const FIRST_CHUNK_FRACTION = 1_000_000 / TOTAL_MIN;

/** 假 FS：只累计每个路径写入的字节数（模型文件可达 32MB，测试里不需要真的留字节）。 */
class FakeFileSystem implements FileSystemApi {
  private readonly written = new Map<string, number>();

  async readFile(path: string): Promise<Uint8Array> {
    throw new Error('unexpected readFile: ' + path);
  }

  async writeFile(path: string): Promise<void> {
    this.written.set(path, 0);
  }

  async appendFile(path: string, data: Uint8Array): Promise<void> {
    this.written.set(path, (this.written.get(path) ?? 0) + data.length);
  }

  async exists(path: string): Promise<boolean> {
    return this.written.has(path);
  }

  async delete(path: string): Promise<void> {
    this.written.delete(path);
  }

  async list(): Promise<string[]> {
    return [];
  }

  /** 当前 `.part` 文件长度 —— 假 `commit` 用它回填模型大小。 */
  bytesOf(fileName: string): number {
    return this.written.get(`${DIR}/${fileName}.part`) ?? 0;
  }

  partFiles(): string[] {
    return [...this.written.keys()].filter((path) => path.endsWith('.part')).sort();
  }
}

interface FakeNativeOptions {
  readonly failStatus?: boolean;
  readonly failRemove?: boolean;
}

/** `ReaderMangaModels` 插件的假实现（`NativeMangaModels` 的 native 端口）。 */
class FakeNative {
  readonly files: Record<MangaModel, number> = { det: 0, rec: 0, bubble: 0 };
  statusCalls = 0;
  readonly commits: MangaModel[] = [];
  removals = 0;
  /** 设置后 `status()` 会等它 resolve —— 用来观察 `checking` 快照。 */
  statusGate: Promise<void> | null = null;

  constructor(private readonly fs: FakeFileSystem, private readonly options: FakeNativeOptions = {}) {}

  async status(): Promise<{ files: Record<MangaModel, number> }> {
    this.statusCalls += 1;
    if (this.statusGate) await this.statusGate;
    if (this.options.failStatus) throw new Error('native status failed');
    return { files: { ...this.files } };
  }

  async commit({ model }: { model: MangaModel }): Promise<{ size: number }> {
    this.commits.push(model);
    const size = this.fs.bytesOf(FILE[model]);
    this.files[model] = size;
    return { size };
  }

  async remove(): Promise<void> {
    this.removals += 1;
    if (this.options.failRemove) throw new Error('native remove failed');
    this.files.det = 0;
    this.files.rec = 0;
    this.files.bubble = 0;
  }

  async infer(): Promise<{ tokens: number[]; confidence: number[] }> {
    return { tokens: [], confidence: [] };
  }

  async read(): Promise<{ data: string }> {
    return { data: '' };
  }

  async release(): Promise<void> {
    /* no sessions */
  }
}

type Part = Uint8Array | Promise<void>;

interface Script {
  readonly status?: number;
  readonly size: number;
  /** 依次产出：字节 = 一个分片；Promise = 先等它（用来卡住下载中途）。 */
  readonly parts: readonly Part[];
}

/** 按调用顺序回放的假 HTTP 流：不触网，`consume` 全部由脚本驱动。 */
class ScriptedHttp implements HttpClient {
  readonly requests: HttpRequest[] = [];

  constructor(private readonly scripts: readonly Script[]) {}

  async request(): Promise<HttpResponse> {
    throw new Error('request() is not expected');
  }

  async consume<T>(req: HttpRequest, consumer: (response: HttpStreamResponse) => Promise<T>): Promise<T> {
    const script = this.scripts[this.requests.length];
    this.requests.push(req);
    if (!script) throw new Error('unexpected consume: ' + req.url);
    const parts = script.parts;
    const chunks = (async function* generate() {
      for (const part of parts) {
        if (part instanceof Uint8Array) yield part;
        else await part;
      }
    })();
    return consumer({ status: script.status ?? 200, headers: {}, url: req.url, size: script.size, chunks });
  }
}

function gate(): { wait: Promise<void>; release: () => void } {
  let release!: () => void;
  const wait = new Promise<void>((resolve) => { release = resolve; });
  return { wait, release };
}

/** 轮询等待条件成立（下载是异步推进的，没有可 await 的中间点）。 */
async function until(predicate: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 1_000; attempt += 1) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
  throw new Error('condition was not reached');
}

function harness(scripts: readonly Script[] = [], files: Partial<Record<MangaModel, number>> = {}, options: FakeNativeOptions = {}) {
  const fs = new FakeFileSystem();
  const native = new FakeNative(fs, options);
  Object.assign(native.files, files);
  const http = new ScriptedHttp(scripts);
  const models = new NativeMangaModels(fs, http, native);
  return { fs, native, http, models };
}

function record(models: NativeMangaModels): { seen: MangaModelStatus[]; stop: () => void } {
  const seen: MangaModelStatus[] = [];
  const stop = models.subscribeStatus(() => { seen.push(models.statusSnapshot()); });
  return { seen, stop };
}

const fullDownload = (): Script[] => [
  { size: 9_000_000, parts: [new Uint8Array(9_000_000)] },
  { size: 19_000_000, parts: [new Uint8Array(19_000_000)] },
  { size: 4_000_000, parts: [new Uint8Array(4_000_000)] },
];

describe('共享模型状态快照（TranslateModelManager.kt:97-99 DownloadState）', () => {
  it('初始快照是 idle，同一状态返回同一对象', () => {
    const { models } = harness();
    expect(models.statusSnapshot()).toEqual({ kind: 'idle' });
    expect(models.statusSnapshot()).toBe(models.statusSnapshot());
    expect(models.ready).toBe(false);
    expect(models.totalBytes).toBe(0);
  });

  it('refresh 先报 checking，再按原生文件报 ready，并通知订阅者', async () => {
    const { models, native } = harness([], { det: 1, rec: 1, bubble: 1 });
    const statusGate = gate();
    native.statusGate = statusGate.wait;
    const { seen, stop } = record(models);

    const pending = models.refresh();
    // `refresh` 在 operations 锁上排队，`checking` 在拿到锁的那一刻发布。
    await until(() => models.statusSnapshot().kind === 'checking');
    statusGate.release();
    await expect(pending).resolves.toBe(true);

    expect(seen).toEqual([{ kind: 'checking' }, { kind: 'ready' }]);
    expect(models.statusSnapshot()).toEqual({ kind: 'ready' });
    expect(models.ready).toBe(true);
    stop();
  });

  it('refresh 发现模型缺失 → 回到 idle（不是 failed）', async () => {
    const { models } = harness();
    const { seen } = record(models);
    await expect(models.refresh()).resolves.toBe(false);
    expect(seen).toEqual([{ kind: 'checking' }, { kind: 'idle' }]);
    expect(models.statusSnapshot()).toEqual({ kind: 'idle' });
  });

  it('refresh 失败 → failed 并照常抛错；恢复后能重新报 ready', async () => {
    const { models, native } = harness([], {}, { failStatus: true });
    const { seen } = record(models);
    await expect(models.refresh()).rejects.toThrow('native status failed');
    expect(models.statusSnapshot()).toEqual({ kind: 'failed', reason: 'native status failed' });

    native.statusGate = null;
    const healthy = harness([], { det: 2, rec: 3, bubble: 4 }).models;
    await healthy.refresh();
    expect(healthy.statusSnapshot()).toEqual({ kind: 'ready' });
    // 上一个实例的状态不该被别人的 refresh 影响。
    expect(seen).toEqual([{ kind: 'checking' }, { kind: 'failed', reason: 'native status failed' }]);
  });

  it('重复到达同一状态时不重复通知（避免 useSyncExternalStore 空转）', async () => {
    const { models } = harness();
    await models.remove();
    const { seen } = record(models);
    await models.remove();
    expect(seen).toEqual([]);
    expect(models.statusSnapshot()).toEqual({ kind: 'idle' });
  });

  it('取消订阅后不再收到通知，且重复取消安全', async () => {
    const { models } = harness([], { det: 1, rec: 1, bubble: 1 });
    const seen: MangaModelStatus[] = [];
    const stop = models.subscribeStatus(() => { seen.push(models.statusSnapshot()); });
    stop();
    stop();
    await models.refresh();
    expect(seen).toEqual([]);
  });

  it('监听者抛错不影响 refresh / 下载', async () => {
    const { models } = harness(fullDownload());
    models.subscribeStatus(() => { throw new Error('listener boom'); });
    const seen: MangaModelStatus[] = [];
    models.subscribeStatus(() => { seen.push(models.statusSnapshot()); });
    await expect(models.ensureDownloaded()).resolves.toBeNull();
    expect(models.statusSnapshot()).toEqual({ kind: 'ready' });
    expect(seen.at(-1)).toEqual({ kind: 'ready' });
    expect(seen.map((status) => status.kind)).toContain('downloading');
  });
});

describe('ensureDownloaded 的进度与失败（:176-204）', () => {
  it('下载途中快照带精确总体进度，迟到订阅者读到的就是当前进度', async () => {
    const firstChunk = gate();
    const { models, native } = harness([
      { size: 9_000_000, parts: [new Uint8Array(1_000_000), firstChunk.wait, new Uint8Array(8_000_000)] },
      ...fullDownload().slice(1),
    ]);
    const reports: number[] = [];
    const pending = models.ensureDownloaded((fraction) => { reports.push(fraction); });

    await until(() => models.statusSnapshot().kind === 'downloading');
    await until(() => reports.length > 0);
    const snapshot = models.statusSnapshot();
    expect(snapshot).toEqual({ kind: 'downloading', progress: FIRST_CHUNK_FRACTION });
    expect(reports[0]).toBe(FIRST_CHUNK_FRACTION);
    // 精确进度 = 回调最后一次报的值（同一来源），不是取整或估算。
    expect((snapshot as { progress: number }).progress).toBe(reports.at(-1));

    // 下载进行中的迟到订阅者：快照立即给出当前精确进度，并被纳入同一轮下载。
    const late: number[] = [];
    const latePending = models.ensureDownloaded((fraction) => { late.push(fraction); });
    expect(models.statusSnapshot()).toEqual({ kind: 'downloading', progress: FIRST_CHUNK_FRACTION });
    expect(native.statusCalls).toBe(1);

    firstChunk.release();
    await expect(pending).resolves.toBeNull();
    await expect(latePending).resolves.toBeNull();
    expect(reports.at(-1)).toBe(1);
    expect(late.at(-1)).toBe(1);
    expect(models.statusSnapshot()).toEqual({ kind: 'ready' });
    expect(models.ready).toBe(true);
    expect(native.commits).toEqual(['det', 'rec', 'bubble']);
    expect(native.statusCalls).toBe(1);
    // `.part` 临时文件全部清理。
    expect(models.totalBytes).toBe(TOTAL_MIN);
  });

  it('进度观察者抛错不会让一次有效下载失败（其余观察者照常收到进度）', async () => {
    const { models } = harness(fullDownload());
    const seen: number[] = [];
    models.ensureDownloaded(() => { throw new Error('observer boom'); });
    const pending = models.ensureDownloaded((fraction) => { seen.push(fraction); });

    await expect(pending).resolves.toBeNull();
    expect(models.statusSnapshot()).toEqual({ kind: 'ready' });
    expect(seen.at(-1)).toBe(1);
  });

  it('下载失败 → 快照 failed，返回失败原因（不抛）', async () => {
    const { models, fs } = harness([
      { status: 500, size: 0, parts: [] },
      { status: 500, size: 0, parts: [] },
    ]);
    const { seen } = record(models);
    const message = await models.ensureDownloaded();
    expect(message).toContain('文字检测模型下载失败');
    expect(models.statusSnapshot()).toEqual({ kind: 'failed', reason: message });
    expect(seen.at(-1)).toEqual({ kind: 'failed', reason: message });
    await models.refresh();
    expect(models.statusSnapshot()).toEqual({ kind: 'failed', reason: message });
    expect(fs.partFiles()).toEqual([]);
    expect(models.ready).toBe(false);
  });

  it('原生 status 失败时 ensureDownloaded 也落到 failed', async () => {
    const { models } = harness([], {}, { failStatus: true });
    const message = await models.ensureDownloaded();
    expect(message).toBe('native status failed');
    expect(models.statusSnapshot()).toEqual({ kind: 'failed', reason: 'native status failed' });
  });

  it('模型已就位时 ensureDownloaded 直接报 ready，不闪 downloading', async () => {
    const { models } = harness([], { det: 9_000_000, rec: 19_000_000, bubble: 4_000_000 });
    const { seen } = record(models);
    const reports: number[] = [];
    await expect(models.ensureDownloaded((fraction) => { reports.push(fraction); })).resolves.toBeNull();
    expect(seen).toEqual([{ kind: 'checking' }, { kind: 'ready' }]);
    expect(seen.some((status) => status.kind === 'downloading')).toBe(false);
    expect(reports).toEqual([1]);
    expect(models.statusSnapshot()).toEqual({ kind: 'ready' });
  });
});

describe('remove 与并发顺序', () => {
  it('remove 成功后报 idle、清空可读性，并通知订阅者', async () => {
    const { models, native } = harness([], { det: 9_000_000, rec: 19_000_000, bubble: 4_000_000 });
    await models.refresh();
    expect(models.statusSnapshot()).toEqual({ kind: 'ready' });
    const { seen } = record(models);

    await models.remove();
    expect(native.removals).toBe(1);
    expect(models.statusSnapshot()).toEqual({ kind: 'idle' });
    expect(models.ready).toBe(false);
    expect(models.totalBytes).toBe(0);
    expect(seen).toEqual([{ kind: 'idle' }]);
  });

  it('remove 失败时保留真实可用性描述，错误照常抛出', async () => {
    const { models } = harness([], { det: 9_000_000, rec: 19_000_000, bubble: 4_000_000 }, { failRemove: true });
    await models.refresh();
    const { seen } = record(models);
    await expect(models.remove()).rejects.toThrow('native remove failed');
    // 删除失败 ≠ 下载失败：模型文件还在，快照仍是 ready。
    expect(models.statusSnapshot()).toEqual({ kind: 'ready' });
    expect(seen).toEqual([]);
  });

  it('下载进行中排队的 remove 最后生效：最终快照是 idle，不是过期的 ready', async () => {
    const firstChunk = gate();
    const { models } = harness([
      { size: 9_000_000, parts: [new Uint8Array(1_000_000), firstChunk.wait, new Uint8Array(8_000_000)] },
      ...fullDownload().slice(1),
    ]);
    const reports: number[] = [];
    const download = models.ensureDownloaded((fraction) => { reports.push(fraction); });
    await until(() => reports.length > 0);

    // remove 在 operations 锁上排队，必须等下载结束才执行。
    const removal = models.remove();
    expect(models.statusSnapshot().kind).toBe('downloading');

    firstChunk.release();
    await download;
    // 下载那一段的最终快照绝不能是过期的 downloading —— 要么 ready（remove 还没拿到锁），
    // 要么已经由 remove 翻成 idle；两者都不可能把旧进度留在快照里。
    expect(models.statusSnapshot().kind).not.toBe('downloading');
    await removal;
    expect(models.statusSnapshot()).toEqual({ kind: 'idle' });
    expect(models.ready).toBe(false);
  });

  it('并发 ensureDownloaded 去重为一次下载，回调计数互不影响', async () => {
    const firstChunk = gate();
    const { models } = harness([
      { size: 9_000_000, parts: [new Uint8Array(1_000_000), firstChunk.wait, new Uint8Array(8_000_000)] },
      ...fullDownload().slice(1),
    ]);
    const first: number[] = [];
    const second: number[] = [];
    const a = models.ensureDownloaded((fraction) => { first.push(fraction); });
    const b = models.ensureDownloaded((fraction) => { second.push(fraction); });
    await until(() => first.length > 0);
    firstChunk.release();
    await expect(Promise.all([a, b])).resolves.toEqual([null, null]);
    expect(first.at(-1)).toBe(1);
    expect(second.at(-1)).toBe(1);
    expect(models.statusSnapshot()).toEqual({ kind: 'ready' });
  });
});
