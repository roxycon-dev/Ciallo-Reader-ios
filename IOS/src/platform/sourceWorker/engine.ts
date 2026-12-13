import { AsyncMutex } from '@core/library/contentMutationGate';
import type { JsSourceEngineApi } from '@core/source/js/jsSourceEngine';
import type { CancellationSignal, HttpResponseSpec } from '@core/source/js/jsPlatform';
import { checkInsecureTlsRequest, checkSourceUrl, CREDENTIAL_HEADER_NAMES } from '@core/source/networkCalls';
import { IMPORTED_SOURCE_NETWORK_UNAVAILABLE } from '@core/source/js/importedComicSourceNetwork';
import type { HttpRequest, SecureStore } from '@platform/interfaces';
import type { PlatformBundle } from '@platform/index';
import type { SourceWorkerBoot, SourceWorkerOperation, SourceWorkerRequest, SourceWorkerResponse, WorkerBitmap } from './protocol';
import { verifySourceWebsite } from '@platform/ios-native/websiteVerification';
import { isHttp2Rejection, markHttp1Forced, needsHttp1 } from '@platform/web/webHttpProtocol';
import SourceWorker from './entry.ts?worker&inline';
import { sourceWorkerPool } from './pool';

/**
 * E99：`Priority` 是 RFC 9218 的 HTTP/2 / HTTP/3 流优先级提示，在 HTTP/1.1
 * 连接上没有语义，部分对端会据此直接断连。Kotlin 侧靠「这四站从不发 h2」绕开
 * （`JsMessageHandler.kt:198-209`），iOS 侧只能在已判定的源上把它去掉。
 */
function dropPriorityHint(headers: Record<string, string>): void {
  for (const name of Object.keys(headers)) {
    if (name.toLowerCase() === 'priority') delete headers[name];
  }
}

export class EnginePreferences {
  values: Record<string, string> = {};
  private writes: Promise<void> = Promise.resolve();
  private loaded = false;
  private loading: Promise<void> | null = null;
  constructor(private readonly secure: SecureStore, private readonly key: string) {}
  async load(): Promise<void> {
    if (this.loaded) return;
    if (this.loading) return this.loading;
    this.loading = this.loadValues();
    try { await this.loading; } finally { this.loading = null; }
  }
  private async loadValues(): Promise<void> {
    const raw = await this.secure.get(this.key);
    if (raw !== null) {
      let parsed: unknown;
      try { parsed = JSON.parse(raw); }
      catch {
        // A malformed entry must not prevent unrelated bundled sources from starting.
        // Leave the value on disk intact until this store is deliberately updated.
        this.loaded = true;
        return;
      }
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        this.values = Object.fromEntries(Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
      }
    }
    this.loaded = true;
  }
  update(values: Record<string, string>): void {
    this.values = { ...values };
    const json = JSON.stringify(this.values);
    this.writes = this.writes.catch(() => {}).then(() => this.secure.set(this.key, json));
  }
  flush(): Promise<void> { return this.writes; }
}

export async function decodeImage(bytes: Uint8Array): Promise<WorkerBitmap> {
  const url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>]));
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const width = image.naturalWidth; const height = image.naturalHeight;
    if (!width || !height || width * height * 4 > 64 * 1024 * 1024) throw new Error('脚本图像内存预算不足');
    const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (context === null) throw new Error('无法准备图片像素');
    context.drawImage(image, 0, 0);
    return { width, height, data: new Uint8Array(context.getImageData(0, 0, width, height).data.buffer) };
  } finally { URL.revokeObjectURL(url); }
}

/** Main-page proxy. Third-party scripts and synchronous handlers never run here. */
export class SourceWorkerEngine implements JsSourceEngineApi {
  private worker: Worker | null = null;
  private ready: Promise<void> | null = null;
  private sequence = 0;
  private logged = false;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private bootTimer: ReturnType<typeof setTimeout> | null = null;
  private bootReject: ((reason: Error) => void) | null = null;
  private revision = 0;
  private executions = 0;
  private readonly dispatchGate = new AsyncMutex();
  private interactive = false;
  private ownerLifetime = new AbortController();
  private hostLifetime = new AbortController();
  private lifecycle = new AbortController();
  private initializationCode = '';
  private pending = new Map<number, { resolve(value: unknown): void; reject(reason: Error): void; timer: ReturnType<typeof setTimeout> }>();

  constructor(private readonly platform: PlatformBundle, private readonly boot: Omit<SourceWorkerBoot, 'preferences'>,
    readonly preferences: EnginePreferences, private readonly input: (title: string, image: string | null, signal?: AbortSignal) => Promise<string>) {
    this.logged = preferences.values[`logged_${boot.sourceKey}`] === 'true';
  }

  private start(): Promise<void> {
    if (this.ready) return this.ready;
    const revision = this.revision;
    this.ready = this.preferences.load().then(() => {
      if (revision !== this.revision) throw new Error('书源引擎已释放');
      this.logged = this.preferences.values[`logged_${this.boot.sourceKey}`] === 'true';
      return this.startLoaded();
    }).catch((error: unknown) => { if (revision === this.revision) this.reset(error instanceof Error ? error : new Error('书源引擎初始化失败')); throw error; });
    return this.ready;
  }

  private startLoaded(): Promise<void> {
    const worker = new SourceWorker();
    this.worker = worker;
    this.hostLifetime = new AbortController();
    this.ready = new Promise<void>((resolve, reject) => {
      this.bootReject = reject;
      const bootTimeout = setTimeout(() => this.reset(new Error('书源引擎初始化超时')), 15_000); this.bootTimer = bootTimeout;
      worker.onerror = (event) => { if (worker !== this.worker) return; clearTimeout(bootTimeout); this.reset(new Error(event.message)); };
      worker.onmessage = (event: MessageEvent<SourceWorkerResponse>) => {
        if (worker !== this.worker) return;
        const message = event.data;
        if (message.type === 'ready') { clearTimeout(bootTimeout); this.bootTimer = null; this.bootReject = null; resolve(); return; }
        if (message.type === 'bootError') { this.reset(new Error(message.error)); return; }
        if (message.type === 'preferences') { this.preferences.update(message.values); return; }
        if (message.type === 'host') { void this.handleHost(worker, message); return; }
        if (message.type !== 'result') return;
        this.logged = message.logged;
        const pending = this.pending.get(message.id);
        if (!pending) return;
        this.pending.delete(message.id); clearTimeout(pending.timer);
        if (message.ok) void this.preferences.flush().then(() => pending.resolve(message.value), pending.reject);
        else pending.reject(new Error(message.error ?? '书源脚本执行失败'));
      };
      worker.postMessage({ type: 'boot', boot: { ...this.boot, preferences: this.preferences.values, initializationCode: this.initializationCode } } satisfies SourceWorkerRequest);
    });
    return this.ready;
  }

  private async handleHost(worker: Worker, message: Extract<SourceWorkerResponse, { type: 'host' }>): Promise<void> {
    if (worker !== this.worker) return;
    const signal = this.hostLifetime.signal;
    try {
      const imported = this.boot.importedScope != null;
      if (!this.interactive && (message.request.method === 'input' || message.request.method === 'verify')) {
        throw new Error('该书源需要验证，请在书源管理中打开验证页面');
      }
      let value: HttpResponseSpec | string;
      if (message.request.method === 'input') {
        value = await this.input(message.request.title, message.request.image, signal);
      } else if (message.request.method === 'verify') {
        if (imported) throw new Error('本地漫画源暂不支持站点验证窗口');
        checkSourceUrl(message.request.url);
        value = JSON.stringify(await verifySourceWebsite(message.request.url, message.request.userAgent, false, signal));
      } else {
        const request = message.request.request;
        if (imported && !this.boot.restrictedSourceHttp) throw new Error(IMPORTED_SOURCE_NETWORK_UNAVAILABLE);
        checkSourceUrl(request.url);
        if (!/^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)$/i.test(request.method)) throw new Error('无效的书源请求方法');
        if (new URL(request.url).protocol !== 'https:' && Object.keys(request.headers).some((key) =>
          CREDENTIAL_HEADER_NAMES.some((credential) => key.toLowerCase() === credential),
        )) throw new Error('非 HTTPS 书源不能发送登录凭据');
        const insecureTls = !imported && this.boot.insecureTls && request.insecureTls === true;
        if (insecureTls) checkInsecureTlsRequest(request.url, request.headers);
        const headers: Record<string, string> = { ...request.headers };
        if (needsHttp1(this.boot.sourceKey)) dropPriorityHint(headers);
        const send = (): ReturnType<PlatformBundle['http']['request']> => this.platform.http.request({
          url: request.url, method: request.method.toUpperCase() as NonNullable<HttpRequest['method']>, headers,
          ...(request.body == null ? {} : { body: request.body }), timeoutMs: request.timeouts?.callMs ?? 60_000, signal, maxResponseBytes: 32 * 1024 * 1024,
          ...(insecureTls ? { insecureTls: true } : {}),
          ...(imported ? { restrictedSource: true } : {}),
        });
        const response = await this.requestWithHttp1Fallback(this.boot.sourceKey, send);
        const cookie = Object.entries(response.headers).find(([name]) => name.toLowerCase() === 'set-cookie')?.[1];
        value = { status: response.status, finalUrl: response.url, headers: response.headers,
          body: response.body, setCookies: cookie ? cookie.split(/,(?=\s*[^;,=\s]+\s*=)/) : [] };
      }
      if (worker === this.worker && !signal.aborted) worker.postMessage({ type: 'hostResult', id: message.id, ok: true, value } satisfies SourceWorkerRequest);
    } catch (error) {
      if (worker === this.worker) worker.postMessage({ type: 'hostResult', id: message.id, ok: false,
        error: error instanceof Error ? error.message : '书源宿主调用失败' } satisfies SourceWorkerRequest);
    }
  }

  /**
   * E99 —— host-call `http` 分支的「HTTP/2 断连 → 标记 → 重试一次」。
   *
   * Kotlin `JsMessageHandler.kt:198-209`：
   * `CronetEngine.Builder(context).enableHttp2(sourceKey in setOf("mycomic",
   * "nhentai", "pufei", "bilimanga"))` —— 这四站**从不发 h2**。
   *
   * iOS 的 WKWebView / URLSession 由 ALPN 协商协议，JS 与原生插件都没有
   * 「本请求禁用 h2」的开关，所以最强等效就是：首次按默认发（可能走 h2），
   * 失败且被 `isHttp2Rejection` 归类为对端 h2 断连时标记该源并**只重试一次**。
   *
   * 重试仍失败则把**第一次**的错误原样上抛 —— 换掉它会掩盖真实原因，吞掉它会
   * 让 worker 侧拿到一个假的成功结果。
   */
  private async requestWithHttp1Fallback<T>(sourceKey: string, send: () => Promise<T>): Promise<T> {
    try {
      return await send();
    } catch (error) {
      if (!isHttp2Rejection(error)) throw error;
      markHttp1Forced(sourceKey);
      try {
        return await send();
      } catch {
        throw error;
      }
    }
  }

  private async run(operation: SourceWorkerOperation, signal: CancellationSignal = null, interactive = false): Promise<unknown> {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const owner = this.ownerLifetime.signal;
    let dispatched = false;
    let rejectWaiting!: (reason: unknown) => void;
    const cancelled = new Promise<never>((_resolve, reject) => { rejectWaiting = reject; });
    const abortWaiting = () => {
      if (!dispatched) rejectWaiting(new DOMException('Aborted', 'AbortError'));
    };
    const disposeWaiting = () => { if (!dispatched) rejectWaiting(owner.reason); };
    signal?.addEventListener('abort', abortWaiting, { once: true });
    owner.addEventListener('abort', disposeWaiting, { once: true });
    // The realm runs one operation at a time. A queued cancellation must never
    // terminate the active operation or dispatch work after it was cancelled.
    const work = this.dispatchGate.withLock(async () => {
      if (owner.aborted) throw owner.reason;
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      dispatched = true;
      this.interactive = interactive;
      try { return await this.runInWorker(operation, signal); }
      finally { this.interactive = false; }
    });
    try { return await Promise.race([work, cancelled]); }
    finally {
      signal?.removeEventListener('abort', abortWaiting);
      owner.removeEventListener('abort', disposeWaiting);
    }
  }

  private async runInWorker(operation: SourceWorkerOperation, signal: CancellationSignal): Promise<unknown> {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.executions++;
    const revision = this.revision, lifecycle = this.lifecycle.signal;
    let cancelled!: (reason: Error) => void;
    const cancellation = new Promise<never>((_resolve, reject) => { cancelled = reject; });
    const released = () => cancelled(lifecycle.reason as Error);
    lifecycle.addEventListener('abort', released, { once: true });
    const abort = (): void => this.reset(new DOMException('Aborted', 'AbortError'));
    signal?.addEventListener('abort', abort, { once: true });
    let release: (() => void) | undefined;
    try {
      if (signal?.aborted) abort();
      const execute = async () => {
        if (revision !== this.revision) throw new Error('书源引擎已释放');
        release = await sourceWorkerPool.acquire(this, () => this.reset(), signal);
        if (revision !== this.revision) throw new Error('书源引擎已释放');
        await this.start();
        if (revision !== this.revision || signal?.aborted) throw new DOMException('Aborted', 'AbortError');
        const id = ++this.sequence;
        return new Promise((resolve, reject) => {
          const timer = setTimeout(() => this.reset(new Error('书源脚本执行超过 45 秒')), 46_000);
          this.pending.set(id, { resolve, reject, timer });
          this.worker!.postMessage({ type: 'operation', id, operation } satisfies SourceWorkerRequest);
        });
      };
      return await Promise.race([execute(), cancellation]);
    } finally {
      signal?.removeEventListener('abort', abort);
      lifecycle.removeEventListener('abort', released);
      this.executions--; release?.();
      if (this.executions === 0 && this.worker) this.idleTimer = setTimeout(() => this.reset(), 30_000);
    }
  }

  private reset(reason = new Error('书源引擎已释放')): void {
    this.revision++; const lifecycle = this.lifecycle; this.lifecycle = new AbortController(); lifecycle.abort(reason); this.hostLifetime.abort();
    this.worker?.terminate(); this.worker = null; this.ready = null;
    if (this.idleTimer) clearTimeout(this.idleTimer);
    if (this.bootTimer) clearTimeout(this.bootTimer); this.bootTimer = null;
    const rejectBoot = this.bootReject; this.bootReject = null; rejectBoot?.(reason);
    for (const item of this.pending.values()) { clearTimeout(item.timer); item.reject(reason); }
    this.pending.clear();
    sourceWorkerPool.drop(this, reason);
  }
  setInitializationCode(code: string): void { this.initializationCode = code; }
  async call(code: string, signal: CancellationSignal = null, interactive = true): Promise<string | null> {
    const result = await this.run({ method: 'call', code }, signal, interactive);
    return typeof result === 'string' ? result : null;
  }
  isLoggedIn(): boolean { return this.logged; }
  dispose(): void {
    const lifetime = this.ownerLifetime;
    this.ownerLifetime = new AbortController();
    const reason = new Error('书源引擎已释放');
    lifetime.abort(reason);
    this.reset(reason);
  }
  async setLoggedIn(logged: boolean): Promise<void> {
    if (this.worker) {
      await this.run({ method: 'setLoggedIn', logged });
    } else {
      this.logged = logged;
      this.preferences.update({ ...this.preferences.values, [`logged_${this.boot.sourceKey}`]: String(logged) });
      await this.preferences.flush();
    }
  }
  async fetchImageBytes(url: string, headers: Record<string, string>, signal: CancellationSignal = null): Promise<Uint8Array | null> {
    return await this.run({ method: 'imageBytes', url, headers }, signal) as Uint8Array | null;
  }
  async transformImageBlocking(code: string, bytes: Uint8Array): Promise<Uint8Array | null> {
    return await this.run({ method: 'transform', code, bytes, bitmap: await decodeImage(bytes) }) as Uint8Array | null;
  }
}
