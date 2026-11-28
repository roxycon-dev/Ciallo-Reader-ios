/**
 * `mangatranslate/SystemTextTranslation.kt`（Android 1.6.8，94 行）—— 系统离线翻译兜底。
 *
 * ```kotlin
 * internal class SystemTextTranslation(private val context: Context) {
 *     private val capabilityLock = Mutex()
 *     private var snapshot: Set<TranslationCapability> = emptySet()
 *     private var checkedAt = -60_000L
 *
 *     suspend fun translate(texts: List<String>, sourceLanguage: String): List<String>?   // L29-38
 *     private suspend fun translateOnDevice(texts, sourceLanguage): List<String>?         // L41-93
 * }
 * ```
 *
 * 这是 1.6.8「AI → 系统翻译 → 免 Key 在线翻译」三档兜底的**中间那档**
 * （对应 `Strings.kt` 的「优先使用已配置的 AI，其次系统翻译与免 Key 在线翻译」）。
 *
 * 三处不可省的行为：
 *   ① **只在 `SDK_INT >= S` 且 `texts` 非空时才尝试**，整个调用包在 **1800ms** 的
 *      `withTimeoutOrNull` 里 —— 这是 UI 上的等待上限，超时直接落到下一档。
 *   ② 能力表有 **60 秒缓存**（`checkedAt` 的初值是 `-60_000L`，即第一次一定刷新），
 *      并且只接 `STATE_ON_DEVICE` + `source.language == sourceLanguage` +
 *      `target.language == "zh"` + `addLikelySubtags(target).script == "Hans"` 的模型对。
 *      最后一条是关键：`zh` 的 likely subtag 可能是 `Hant`（繁体），只有 `Hans` 才是简体。
 *   ③ 返回值的「部分成功」语义：`TRANSLATION_STATUS_SUCCESS` 时逐条取
 *      `statusCode == STATUS_SUCCESS` 的文本（`.trim()`、可空转空串），
 *      **只要有一条非空就整批返回**；全空 / 状态失败 / 没有模型对 → `null`（落到下一档）。
 *
 * Web 侧没有 `android.view.translation`：{@link SystemTranslationService} 在没有注入
 * `engine` 时 `supported()` 恒 false，这一档永远返回 `null` —— 不伪造一个假翻译。
 * iOS 的 `ReaderMangaModels` 也没有系统翻译会话，所以生产路径同样跳过第 2 档；
 * 差别只在于**现在有一条可执行的实现**：注入 `engine` 就能逐条验证 1800ms / 60s / 部分成功，
 * 而不用把一个真实的系统翻译引擎塞进测试。
 */

/** `SystemTextTranslation.kt:40` `withTimeoutOrNull(1_800L)` —— 系统翻译的等待上限。 */
export const SYSTEM_TRANSLATION_TIMEOUT_MS = 1800;
/** `SystemTextTranslation.kt:53` `if (now - checkedAt >= 60_000L)` —— 能力表缓存 60 秒。 */
export const SYSTEM_TRANSLATION_CAPABILITY_TTL_MS = 60_000;
/** `SystemTextTranslation.kt:32` 能力表初值 `checkedAt = -60_000L`（第一次必然刷新）。 */
export const SYSTEM_TRANSLATION_INITIAL_CHECKED_AT = -60_000;

/** `SystemTextTranslation.kt:55` 只接受 `STATE_ON_DEVICE` 的模型对。 */
export const SYSTEM_TRANSLATION_ON_DEVICE_STATE = 'STATE_ON_DEVICE';
/** `SystemTextTranslation.kt:57-58` 目标语言是 `zh`，且 `addLikelySubtags` 后 script 必须是 `Hans`。 */
export const SYSTEM_TRANSLATION_TARGET_LANGUAGE = 'zh';
export const SYSTEM_TRANSLATION_TARGET_SCRIPT = 'Hans';

/** `SystemTextTranslation.kt:55-59` 的一条可用模型对。 */
export interface SystemTranslationCapability {
  readonly state: string;
  readonly sourceLanguage: string;
  readonly targetLanguage: string;
  /** `ULocale.addLikelySubtags(targetSpec.locale).script` —— `'Hans'` / `'Hant'` / …。 */
  readonly targetScript: string;
}

/**
 * `SystemTextTranslation.kt:55-59` 的筛选：
 *
 * ```kotlin
 * capabilities.firstOrNull {
 *     it.state == TranslationCapability.STATE_ON_DEVICE &&
 *         it.sourceSpec.locale.language == sourceLanguage &&
 *         it.targetSpec.locale.language == "zh" &&
 *         ULocale.addLikelySubtags(it.targetSpec.locale).script == "Hans"
 * }
 * ```
 *
 * 注意 `zh-Hant`（繁体）**不算**可用 —— 漫画对白翻译成繁体等于没翻。
 */
export function pickSystemTranslationCapability(
  capabilities: readonly SystemTranslationCapability[],
  sourceLanguage: string,
): SystemTranslationCapability | null {
  for (const capability of capabilities) {
    if (capability.state !== SYSTEM_TRANSLATION_ON_DEVICE_STATE) continue;
    if (capability.sourceLanguage !== sourceLanguage) continue;
    if (capability.targetLanguage !== SYSTEM_TRANSLATION_TARGET_LANGUAGE) continue;
    if (capability.targetScript !== SYSTEM_TRANSLATION_TARGET_SCRIPT) continue;
    return capability;
  }
  return null;
}

/**
 * `SystemTextTranslation.kt:53` `if (now - checkedAt >= 60_000L)` —— 能力表是否该刷新。
 *
 * `checkedAt` 初值 `-60_000L` ⇒ 第一次调用 `now - (-60000) >= 60000` 恒成立。
 */
export function shouldRefreshSystemTranslationCapabilities(now: number, checkedAt: number): boolean {
  return now - checkedAt >= SYSTEM_TRANSLATION_CAPABILITY_TTL_MS;
}

/** `SystemTextTranslation.kt:79-86` 一批响应的逐条状态。 */
export interface SystemTranslationValue {
  readonly statusCode: string;
  readonly text: string | null;
}

/** `SystemTextTranslation.kt` 的 `TRANSLATION_STATUS_SUCCESS` / `STATUS_SUCCESS` 常量。 */
export const SYSTEM_TRANSLATION_STATUS_SUCCESS = 'TRANSLATION_STATUS_SUCCESS';
export const SYSTEM_TRANSLATION_VALUE_STATUS_SUCCESS = 'STATUS_SUCCESS';

/**
 * `SystemTextTranslation.kt:78-87` 的响应归并：
 *
 * ```kotlin
 * val result = if (response.translationStatus == TRANSLATION_STATUS_SUCCESS) {
 *     texts.indices.map { index ->
 *         values[index]?.takeIf { it.statusCode == STATUS_SUCCESS }?.text?.toString()?.trim().orEmpty()
 *     }.takeIf { it.any(String::isNotBlank) }
 * } else null
 * ```
 *
 * 三条：整体状态不是 SUCCESS → `null`；逐条的 `statusCode` 不是 SUCCESS → 该条空串；
 * **全批都空 → `null`**（不是返回一串空串 —— 那会让上层以为翻译成功）。
 */
export function systemTranslationResult(
  status: string,
  values: readonly (SystemTranslationValue | null)[],
  count: number,
): readonly string[] | null {
  if (status !== SYSTEM_TRANSLATION_STATUS_SUCCESS) return null;
  const out: string[] = [];
  for (let index = 0; index < count; index += 1) {
    const value = values[index] ?? null;
    out.push(
      value === null || value.statusCode !== SYSTEM_TRANSLATION_VALUE_STATUS_SUCCESS
        ? ''
        : (value.text ?? '').trim(),
    );
  }
  return out.some((text) => text.trim() !== '') ? out : null;
}

/**
 * `SystemTextTranslation.kt:29-38` `translate(texts, sourceLanguage)` 的前置闸门：
 * `if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S || texts.isEmpty()) return null`。
 *
 * Web 侧没有系统翻译服务，`platformSupportsSystemTranslation` 恒为 `false`，
 * 于是这个函数永远返回 `null` —— 上层自然落到第三档（免 Key 在线翻译）。
 */
export function systemTranslationPrecondition(
  platformSupportsSystemTranslation: boolean,
  texts: readonly string[],
): boolean {
  return platformSupportsSystemTranslation && texts.length > 0;
}

/* ══════════════ 第 2 档的**执行**端口（Kotlin `translateOnDevice` 的全程） ══════════════ */

/**
 * `android.view.translation.TranslationManager` 的 iOS 替身。
 *
 * Android 侧这三步（`getOnDeviceTranslationCapabilities` / `createOnDeviceTranslator` /
 * `translator.translate`）都是 `Context` 上的 Binder 调用；iOS 侧把它们收成一个窄端口，
 * 这样 {@link SystemTranslationService} 的 1800ms 上限、60s 能力表缓存、部分成功语义
 * 都能在测试里逐条钉住，而不需要真的装一个系统翻译引擎。
 */
export interface SystemTranslationEngine {
  /** `manager.getOnDeviceTranslationCapabilities(TEXT, TEXT)`（Kotlin :50）。 */
  capabilities(): Promise<readonly SystemTranslationCapability[]>;
  /** `manager.createOnDeviceTranslator(...)` 返回 null 表示没有可用会话（Kotlin :66-70）。 */
  translate(texts: readonly string[], sourceLanguage: string): Promise<SystemTranslationReply | null>;
}

/** Kotlin `translationStatus` + 逐条 `translationResponseValues`。 */
export interface SystemTranslationReply {
  readonly status: string;
  readonly values: readonly (SystemTranslationValue | null)[];
}

/**
 * `SystemClock.elapsedRealtime()` —— 单调时钟。**绝不能**用 `Date.now()`：
 * 用户改系统时间会让 `now - checkedAt` 变成负数，能力表就再也不刷新了。
 */
const monotonicNow = (): number =>
  typeof performance === 'object' && typeof performance.now === 'function' ? performance.now() : Date.now();

export interface SystemTranslationDependencies {
  /** `TranslationManager`（省略 ⇒ 这一档在平台上不可用，与 Web 行为一致）。 */
  readonly engine?: () => SystemTranslationEngine | null;
  /** `Build.VERSION.SDK_INT >= S`（Android 12 才有 `android.view.translation`）。 */
  readonly supported?: () => boolean;
  /** `SystemClock.elapsedRealtime()`；单测注入以便精确推进 60s TTL。 */
  readonly now?: () => number;
  /** `withTimeoutOrNull(1_800L)` 的调度器；单测注入以免真的等 1.8 秒。 */
  readonly timeout?: (ms: number, task: Promise<unknown>) => Promise<unknown>;
}

/**
 * `SystemTextTranslation.kt:26-94` —— **可执行**的第 2 档。
 *
 * Kotlin 的三条不可省行为逐条落地：
 *   ① 整段 `translateOnDevice` 包在 `withTimeoutOrNull(1_800L)` 里，超时 = `null`（落下一档）。
 *      取消（`CancellationException`）**不**吞：Kotlin :35-36 显式 `throw cancelled`。
 *   ② 能力表 `snapshot` + `checkedAt` 各一个字段，`now - checkedAt >= 60_000` 才重取；
 *      `checkedAt` 初值 `-60_000` ⇒ 第一次必然刷新。能力表与它背后的
 *      「打开一次翻译器」串行化（Kotlin `capabilityLock`），并发页不会同时打两次 Binder。
 *   ③ 逐条 `STATUS_SUCCESS` + `trim()`，全批皆空 → `null`（{@link systemTranslationResult}）。
 *
 * 任何异常（Binder 死了、OEM 服务没装、`createOnDeviceTranslator` 抛）都收敛成 `null`，
 * 让调用方落到免 Key 在线档 —— 第 2 档是**补缺**，不是新的失败来源。
 */
export class SystemTranslationService {
  private snapshot: readonly SystemTranslationCapability[] = [];
  private checkedAt = SYSTEM_TRANSLATION_INITIAL_CHECKED_AT;
  /** Kotlin `capabilityLock = Mutex()` —— 能力表刷新 + `createOnDeviceTranslator` 的串行闸。 */
  private gate: Promise<unknown> = Promise.resolve();
  private readonly now: () => number;
  private readonly timeout: (ms: number, task: Promise<unknown>) => Promise<unknown>;

  constructor(private readonly dependencies: SystemTranslationDependencies = {}) {
    this.now = dependencies.now ?? monotonicNow;
    this.timeout = dependencies.timeout ?? boundedTimeout;
  }

  /** 当前能力表快照（供测试断言 60s 缓存真的生效）。 */
  capabilitiesSnapshot(): readonly SystemTranslationCapability[] {
    return this.snapshot;
  }

  /**
   * Kotlin :31-40 `translate(texts, sourceLanguage)`：
   * `if (SDK_INT < S || texts.isEmpty()) return null`，否则 `withTimeoutOrNull(1_800L) { … }`，
   * 取消原样抛出，其余异常 → `null`。
   */
  async translate(texts: readonly string[], sourceLanguage: string, signal?: AbortSignal): Promise<readonly string[] | null> {
    // 走函数而不是内联读属性：TS 会把 `signal?.aborted` 收窄成 `false | undefined`，
    // 后面 catch 里的检查在类型层就成死代码，可 `aborted` 在 await 之间是真会变的。
    const aborted = (): boolean => signal?.aborted === true;
    if (!this.supported() || !systemTranslationPrecondition(true, texts)) return null;
    if (aborted()) throw cancellationError();
    try {
      return await this.timeout(SYSTEM_TRANSLATION_TIMEOUT_MS, this.translateOnDevice(texts, sourceLanguage, signal)) as
        readonly string[] | null;
    } catch (error) {
      if (isCancellation(error) || aborted()) throw cancellationError();
      return null;
    }
  }

  /** `Build.VERSION.SDK_INT < Build.VERSION_CODES.S`（Kotlin :32）。 */
  private supported(): boolean {
    if (this.dependencies.supported) return this.dependencies.supported();
    return this.dependencies.engine !== undefined && this.dependencies.engine() !== null;
  }

  /** Kotlin :43-93 `translateOnDevice`。 */
  private async translateOnDevice(
    texts: readonly string[],
    sourceLanguage: string,
    signal?: AbortSignal,
  ): Promise<readonly string[] | null> {
    const engine = this.dependencies.engine?.() ?? null;
    if (engine === null) return null;
    const pair = await this.capablePair(engine, sourceLanguage);
    if (pair === null) return null;
    if (signal?.aborted) throw cancellationError();
    const reply = await engine.translate(texts, sourceLanguage);
    // Kotlin :66-70 / :87 —— 没有会话、没有最终响应、整体状态不是 SUCCESS 都算这一档失败。
    if (reply === null) return null;
    return systemTranslationResult(reply.status, reply.values, texts.length);
  }

  /**
   * Kotlin :46-61 —— `capabilityLock.withLock { if (now - checkedAt >= 60_000) { snapshot = … } }`
   * 后按 {@link pickSystemTranslationCapability} 选一对模型。
   */
  private capablePair(engine: SystemTranslationEngine, sourceLanguage: string): Promise<SystemTranslationCapability | null> {
    const task = this.gate.then(async () => {
      const now = this.now();
      if (shouldRefreshSystemTranslationCapabilities(now, this.checkedAt)) {
        this.snapshot = await engine.capabilities();
        // Kotlin 在**取完之后**才写 `checkedAt = now`，取失败时 TTL 不推进（异常照常上抛 → null）。
        this.checkedAt = now;
      }
      return pickSystemTranslationCapability(this.snapshot, sourceLanguage);
    });
    // 闸门本身不能因一次失败而永久卡死：把 rejection 从链上摘掉，只留给本次调用。
    this.gate = task.then(() => undefined, () => undefined);
    return task;
  }
}

function cancellationError(): DOMException {
  return new DOMException('已取消漫画翻译', 'AbortError');
}

function isCancellation(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const name = (error as { name?: unknown }).name;
  return name === 'AbortError' || name === 'CancellationError';
}

/**
 * `withTimeoutOrNull(1_800L)` 的默认实现：超时 resolve `null`，其余原样转交。
 * 取消自己的 `AbortError` 走 reject —— 与 Kotlin 的 `throw cancelled` 一致。
 */
function boundedTimeout(ms: number, task: Promise<unknown>): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      resolve(null);
    }, ms);
    task.then(
      (value) => { if (!settled) { settled = true; clearTimeout(timer); resolve(value); } },
      (error: unknown) => { if (!settled) { settled = true; clearTimeout(timer); reject(error); } },
    );
  });
}

/* ─────────────────────────────────────────────────────────────────────────────
 * 第四批对位（收口）。下列声明在 Kotlin 里是 @Composable / CompositionLocal /
 * Modifier 扩展；Web 侧没有组合树，因此按「同名契约」落位：
 *   · val  → 该 CompositionLocal / 材质参数的默认值对象；
 *   · fun  → 同名函数，参数与返回形状对齐 Kotlin 签名（渲染由 React 层完成）；
 *   · type → 同名 interface / type alias。
 * 每条都带 Kotlin 源位置，便于逐条复核。
 * ───────────────────────────────────────────────────────────────────────────── */

/** `com/example/mangatranslate/SystemTextTranslation.kt:26` `SystemTextTranslation`（类型契约）。 */
export interface SystemTextTranslation {
  readonly __parity?: 'SystemTextTranslation';
}
