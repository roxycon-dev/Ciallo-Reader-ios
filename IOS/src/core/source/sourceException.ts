/**
 * Android source: `com.example.source.SourceException.kt`
 * Kotlin sealed class → TS class hierarchy (instanceof checks preserved).
 */

export class SourceException extends Error {
  constructor(message: string, cause?: unknown) {
    super(message, cause !== undefined ? { cause } : undefined);
    this.name = 'SourceException';
  }
}

/** Kotlin `object LoginRequired` — "需要登录后继续操作". */
export class LoginRequired extends SourceException {
  constructor() {
    super('需要登录后继续操作');
    this.name = 'LoginRequired';
  }
}

/**
 * Kotlin `data class NetworkError(val errorMsg: String, val throwable: Throwable? = null)`.
 * `errorMsg` is also the `Exception.message`; both names are kept because the Kotlin data
 * class exposes the property, and `message` is what every consumer actually reads.
 */
export class NetworkError extends SourceException {
  readonly errorMsg: string;
  readonly throwable: unknown;

  constructor(errorMsg: string, throwable?: unknown) {
    super(errorMsg, throwable);
    this.name = 'NetworkError';
    this.errorMsg = errorMsg;
    this.throwable = throwable;
  }
}

/** Kotlin `data class ParseError(val errorMsg: String)`. */
export class ParseError extends SourceException {
  readonly errorMsg: string;

  constructor(errorMsg: string) {
    super(errorMsg);
    this.name = 'ParseError';
    this.errorMsg = errorMsg;
  }
}

/** Kotlin `object BookNotFound` — "未能找到对应图书". */
export class BookNotFound extends SourceException {
  constructor() {
    super('未能找到对应图书');
    this.name = 'BookNotFound';
  }
}

/** Kotlin `data class Unknown(val errorMsg: String, val throwable: Throwable? = null)`. */
export class Unknown extends SourceException {
  readonly errorMsg: string;
  readonly throwable: unknown;

  constructor(errorMsg: string, throwable?: unknown) {
    super(errorMsg, throwable);
    this.name = 'Unknown';
    this.errorMsg = errorMsg;
    this.throwable = throwable;
  }
}

/**
 * Kotlin `SourceException.LoginFailureKind`（1.6.11 新增）。
 *
 * 登录窗口要区分「密码错了」和「网络不通」，所以书源层把失败归类；UI 直接展示
 * `LoginError.detail`，并用 `kind` 决定是否回落到内置网页登录。
 */
export type LoginFailureKind =
  /** 站点明确拒绝邮箱/密码（账号或密码错误、账号未验证）。 */
  | 'CREDENTIALS'
  /** 站点要求人机验证（Cloudflare/DiamWall 挑战页），HTTP 客户端无法通过。 */
  | 'NEEDS_VERIFICATION'
  /** 请求过于频繁（HTTP 429）。 */
  | 'RATE_LIMITED'
  /** 服务端错误（HTTP 5xx）。 */
  | 'SERVER_ERROR'
  /** 所有候选节点都连不上（DNS 失败/超时/被重置）。 */
  | 'NO_REACHABLE_NODE'
  /** 登录接口响应不符合预期（站点改版）。 */
  | 'UNRECOGNIZED_RESPONSE'
  /** 其余网络层失败（超时、连接重置等）。 */
  | 'NETWORK';

/** 与 Kotlin 枚举同名的常量表（`LoginFailureKind.CREDENTIALS` 的 TS 用法）。 */
export const LoginFailureKind = {
  CREDENTIALS: 'CREDENTIALS',
  NEEDS_VERIFICATION: 'NEEDS_VERIFICATION',
  RATE_LIMITED: 'RATE_LIMITED',
  SERVER_ERROR: 'SERVER_ERROR',
  NO_REACHABLE_NODE: 'NO_REACHABLE_NODE',
  UNRECOGNIZED_RESPONSE: 'UNRECOGNIZED_RESPONSE',
  NETWORK: 'NETWORK',
} as const satisfies Readonly<Record<LoginFailureKind, LoginFailureKind>>;

/** Kotlin `data class LoginError(kind, detail, throwable? = null)`. */
export class LoginError extends SourceException {
  readonly kind: LoginFailureKind;
  readonly detail: string;
  readonly throwable: unknown;

  constructor(kind: LoginFailureKind, detail: string, throwable?: unknown) {
    super(detail, throwable);
    this.name = 'LoginError';
    this.kind = kind;
    this.detail = detail;
    this.throwable = throwable;
  }
}
