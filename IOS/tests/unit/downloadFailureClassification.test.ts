/**
 * downloadFailureClassification.test.ts —— `DownloadWorker.failureMessage` 两个重载的 iOS 端口，
 * 以及「行内错误态不塌成一句话」这件事。
 *
 * 权威源（只读，经 `tests/helpers/androidReference()` 读原文，绝不 hand-copy 文案）：
 *   `com/example/download/DownloadWorker.kt`
 *     L49-53 `failureMessage(message: String)`   —— 三支：前台受限 / ENOSPC / 首行≤120⋮兜底
 *     L55-60 `failureMessage(error: Throwable)`  —— 四支：前台受限 / ENOSPC / IOException / 回到 String 重载
 *   `com/example/library/NovelDownloadPanel.kt:337` 行内错误态是
 *     `state is DownloadState.Error -> DownloadWorker.failureMessage(state.message)`
 *     —— `state.message` 是 `String`，**走的是 L49-53 那个字符串重载**。
 *
 * 断言口径（为什么这些断言不是「自证」）：
 *   · 每个期望值都**从 Kotlin 原文现抓**（`-> "…"` 的右值 / `.take(N)` 的 N）。Kotlin 一改，
 *     这里立刻红；端口若把文案改回去，也一样红。
 *   · 再补**行为用例**：同一批 message 在界面上必须落进互不相同的格子。只断言常量相等是抓不到
 *     「分支顺序写错」「IOException 判据漏了超时」这类塌陷的。
 *
 * 已知的**故意共用**：`java.net.SocketTimeoutException` / `InterruptedIOException` /
 * `EOFException` / `ConnectException` / `UnknownHostException` 在 JVM 上都是 `java.io.IOException`
 * 的子类，于是 Kotlin 的第三支把它们**一起**收进「连接中断，请重试」。端口必须保持这个共用
 * （`isIoFailure` 把超时/传输层错误算进 IO），**不能**为了「区分得更细」而给超时单开一条文案 ——
 * 那是 1.6.8 的 Kotlin 没有的行为。真正必须与 IO 分开的是：压缩包损坏、格式不符、磁盘满、前台受限。
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import {
  DOWNLOAD_FAILED_FALLBACK,
  FAILURE_MESSAGE_MAX_CHARS,
  FOREGROUND_RESTRICTED_FAILURE,
  IO_INTERRUPTED_FAILURE,
  STORAGE_FULL_FAILURE,
  eofError,
  failureMessage,
  failureMessageForError,
  failureMessageForText,
  ioError,
  isIoFailure,
  isTimeoutFailure,
  kotlinIsBlank,
} from '@core/download/downloadWorker';

import { androidReference } from '../helpers/androidReference';

const KT = readFileSync(
  androidReference('app/src/main/java/com/example/download/DownloadWorker.kt'),
  'utf8',
);

/** 从 Kotlin 原文里抓第一个捕获组；抓不到就直接让用例失败（防「正则没命中 → 空断言」）。 */
function ktCapture(pattern: RegExp): string {
  const match = pattern.exec(KT);
  expect(match, `Kotlin 原文里匹配不到：${String(pattern)}`).not.toBeNull();
  return match?.[1] ?? '';
}

/* ── 期望值全部来自 Kotlin 原文 ───────────────────────────────────────────── */

/** L50 `message.contains("startForegroundService() not allowed",true) || … -> "后台启动受限，请重试"` */
const KT_TEXT_FOREGROUND = ktCapture(/ForegroundServiceStartNotAllowed"\) -> "([^"]+)"/);
/** L51 `message.contains("ENOSPC",true) -> "存储空间不足"` */
const KT_TEXT_STORAGE = ktCapture(/ENOSPC",true\) -> "([^"]+)"/);
/** L52 尾部 `?: "下载失败，请重试"` */
const KT_TEXT_FALLBACK = ktCapture(/\?:\s*"([^"]+)"\s*$/m);
/** L52 `message.lineSequence().firstOrNull()?.take(120)?.ifBlank { null }` 的 120。 */
const KT_TAKE = Number(ktCapture(/firstOrNull\(\)\?\.take\((\d+)\)/));

/** L56 `foregroundStartRestricted(error) -> "后台启动受限，请重试"` */
const KT_ERROR_FOREGROUND = ktCapture(/foregroundStartRestricted\(error\) -> "([^"]+)"/);
/** L57 `error.message.orEmpty().contains("ENOSPC",true) -> "存储空间不足"` */
const KT_ERROR_STORAGE = ktCapture(/contains\("ENOSPC",true\) -> "([^"]+)"/);
/** L58 `error is java.io.IOException -> "连接中断，请重试"` */
const KT_ERROR_IO = ktCapture(/error is java\.io\.IOException -> "([^"]+)"/);

/** L286 `require(integrity.valid) { integrity.htmlErrorHint ?: "下载文件格式校验失败" }` */
const KT_FORMAT_INVALID = ktCapture(/integrity\.htmlErrorHint \?: "([^"]+)"/);
/** L301 `require(integrity.valid) { tr("下载文件损坏，请重新下载") }` */
const KT_CORRUPT = ktCapture(/require\(integrity\.valid\) \{ tr\("([^"]+)"\) \}/);

describe('DownloadWorker.kt L49-53（String 重载）— 期望值从原文抓，端口逐支命中', () => {
  it('三条文案与 Kotlin 原文逐字，常量不是自证', () => {
    expect(KT_TEXT_FOREGROUND).not.toBe('');
    expect(KT_TEXT_STORAGE).not.toBe('');
    expect(KT_TEXT_FALLBACK).not.toBe('');
    expect(FOREGROUND_RESTRICTED_FAILURE).toBe(KT_TEXT_FOREGROUND);
    expect(STORAGE_FULL_FAILURE).toBe(KT_TEXT_STORAGE);
    expect(DOWNLOAD_FAILED_FALLBACK).toBe(KT_TEXT_FALLBACK);
    // 三条在 Kotlin 里都是**裸字面量**（没有 tr(...) 包着）—— 竞品原文就是这么写的。
    expect(KT).toContain(`-> "${KT_TEXT_FOREGROUND}"`);
    expect(KT).toContain(`-> "${KT_TEXT_STORAGE}"`);
    expect(KT).toContain(`?: "${KT_TEXT_FALLBACK}"`);
  });

  it('前台受限：两条判据（忽略大小写的句子 / 区分大小写的类名）都命中', () => {
    expect(failureMessageForText('startForegroundService() not allowed')).toBe(KT_TEXT_FOREGROUND);
    expect(failureMessageForText('STARTFOREGROUNDSERVICE() NOT ALLOWED')).toBe(KT_TEXT_FOREGROUND);
    expect(failureMessageForText('x ForegroundServiceStartNotAllowed y')).toBe(KT_TEXT_FOREGROUND);
    // 类名那半段没有 ignoreCase（Kotlin `contains("ForegroundServiceStartNotAllowed")`）
    expect(failureMessageForText('foregroundservicestartnotallowed')).toBe('foregroundservicestartnotallowed');
  });

  it('ENOSPC 忽略大小写，且**先于**「首行」兜底', () => {
    expect(failureMessageForText('write failed: enospc')).toBe(KT_TEXT_STORAGE);
    expect(failureMessageForText('ENOSPC')).toBe(KT_TEXT_STORAGE);
  });

  it('`take(120)` 的 N 与 `ifBlank` 的空集口径都来自 Kotlin', () => {
    // 抓的是 `lineSequence().firstOrNull()?.take(N)` 那一条，不是 L44 的 `generateSequence(...).take(8)`：
    // 后者是 cause 链深度，与本函数无关（这条正则一旦退化成 `.take(N)`，本用例会报 8 ≠ 120）。
    expect(KT).toContain('message.lineSequence().firstOrNull()?.take(120)?.ifBlank { null }');
    expect(KT).toContain('.ifBlank { null }');
    expect(FAILURE_MESSAGE_MAX_CHARS).toBe(KT_TAKE);
    expect(KT_TAKE).toBe(120);
  });
});

describe('行内错误态不塌陷：IO / 超时 / 压缩包损坏 / 格式不符 / 磁盘满 / 前台受限', () => {
  /** 这五条必须**两两不同**：用户据此判断「重试有没有用」。 */
  const io = failureMessageForError(ioError('connection reset by peer'));
  const storage = failureMessageForError(new Error('ENOSPC: no space left on device'));
  const foreground = failureMessageForError(
    Object.assign(new Error('boom'), { name: 'ForegroundServiceStartNotAllowedException' }),
  );
  const corrupt = failureMessage(new Error(KT_CORRUPT));
  const formatInvalid = failureMessage(new Error(KT_FORMAT_INVALID));

  it('五条文案两两不同，且各自等于对应 Kotlin 分支的输出', () => {
    expect(io).toBe(KT_ERROR_IO);
    expect(storage).toBe(KT_ERROR_STORAGE);
    expect(foreground).toBe(KT_ERROR_FOREGROUND);
    // 压缩包损坏 / 格式不符都不是 IO、不含 ENOSPC、不涉前台受限 → 原样（首行 ≤120）返回
    expect(corrupt).toBe(KT_CORRUPT);
    expect(formatInvalid).toBe(KT_FORMAT_INVALID);
    expect(new Set([io, storage, foreground, corrupt, formatInvalid]).size).toBe(5);
  });

  it('超时**故意**与 IO 共用一条（JVM 里 SocketTimeoutException 就是 IOException）', () => {
    const timeout = Object.assign(new Error('The request timed out.'), { name: 'TimeoutError' });
    // Kotlin 的判据是 `error is java.io.IOException`，即**按子类**判定；
    // DownloadWorker.kt 自己也靠这条子类关系（L262 `throw java.io.EOFException(…)`、
    // L64 `error is java.io.IOException && error !is java.io.FileNotFoundException`）。
    expect(KT).toContain('throw java.io.EOFException(');
    expect(KT).toContain('error is java.io.IOException && error !is java.io.FileNotFoundException');
    expect(isTimeoutFailure(timeout)).toBe(true);
    expect(isIoFailure(timeout)).toBe(true);
    expect(failureMessageForError(timeout)).toBe(KT_ERROR_IO);
    // 与 IO 共用 ≠ 与「损坏」共用
    expect(failureMessageForError(timeout)).not.toBe(corrupt);
  });

  it('`EOFException`（下载不完整、将尝试续传）同样落 IO 支', () => {
    expect(failureMessage(eofError('文件下载不完整，将尝试续传'))).toBe(KT_ERROR_IO);
  });

  it('已经分类过的 message 再进一次字符串重载是**幂等**的（面板会二次过一遍）', () => {
    // NovelDownloadPanel.kt:337 把 DB/broadcast 里的 message 再喂给 String 重载，
    // 所以「连接中断，请重试」这类结果必须原样通过，不能被改写成别的分类。
    for (const text of [io, storage, foreground, corrupt, formatInvalid, KT_TEXT_FALLBACK]) {
      expect(failureMessageForText(text)).toBe(text);
    }
  });

  it('磁盘满的两条来源不同但都**不塌成**兜底：ENOSPC → 存储空间不足；中文预检 → 首行原文', () => {
    // Kotlin L231 的 `require(…) { tr("存储空间不足，请清理后重试") }` 抛的是
    // IllegalArgumentException，message 里没有 "ENOSPC" → 落「首行」支，不落 ENOSPC 支。
    expect(failureMessage(new Error('存储空间不足，请清理后重试'))).toBe('存储空间不足，请清理后重试');
    expect(failureMessage('存储空间不足，请清理后重试')).not.toBe(KT_TEXT_STORAGE);
    expect(failureMessage('存储空间不足，请清理后重试')).not.toBe(KT_TEXT_FALLBACK);
  });
});

describe('L52 的收尾三件事：首行 / 120 / ifBlank（Kotlin `isBlank` ≠ JS `trim`）', () => {
  it('只取首行（`lineSequence().firstOrNull()`）', () => {
    expect(failureMessageForText('第一行\n第二行')).toBe('第一行');
    expect(failureMessageForText('a\r\nb')).toBe('a');
    expect(failureMessageForText('a\rb')).toBe('a');
    expect(failureMessageForText('a\u2028b')).toBe('a\u2028b');
  });

  it('120 是 `take` 的**含边界**上限', () => {
    expect(failureMessageForText('y'.repeat(KT_TAKE))).toBe('y'.repeat(KT_TAKE));
    expect(failureMessageForText('x'.repeat(200))).toHaveLength(KT_TAKE);
  });

  it('空串 / 纯空白首行 → 兜底；全角空格算空白', () => {
    expect(failureMessageForText('')).toBe(KT_TEXT_FALLBACK);
    expect(failureMessageForText('   \n第二行')).toBe(KT_TEXT_FALLBACK);
    expect(kotlinIsBlank('')).toBe(true);
    expect(kotlinIsBlank('\t \r')).toBe(true);
    expect(failureMessageForText('\u3000')).toBe(KT_TEXT_FALLBACK);
  });

  it('NBSP / U+2007 / U+202F / U+FEFF **不是** Kotlin 的空白 → 原样返回，不换成兜底', () => {
    // `Character.isWhitespace` 对这四个是 false（NBSP 家族是「非断行」，FEFF 是 Cf）；
    // 用 `String.prototype.trim()` 判空会把这些 message 整条吞成「下载失败，请重试」。
    for (const text of ['\u00A0', '\u2007', '\u202F', '\uFEFF']) {
      expect(kotlinIsBlank(text)).toBe(false);
      expect(failureMessageForText(text)).toBe(text);
      expect(failureMessageForText(text)).not.toBe(KT_TEXT_FALLBACK);
    }
  });
});

describe('L55-60（Throwable 重载）的顺序即语义', () => {
  it('前台受限与 ENOSPC 都**先于** IOException；IOException **先于**兜底', () => {
    const foregroundIo = Object.assign(new Error('startForegroundService() not allowed'), { name: 'IOException' });
    expect(failureMessageForError(foregroundIo)).toBe(KT_ERROR_FOREGROUND);
    const storageIo = Object.assign(new Error('No space left (ENOSPC)'), { name: 'IOException' });
    expect(failureMessageForError(storageIo)).toBe(KT_ERROR_STORAGE);
    const emptyIo = Object.assign(new Error(''), { name: 'IOException' });
    expect(failureMessageForError(emptyIo)).toBe(KT_ERROR_IO);
    expect(failureMessageForError(new Error(''))).toBe(KT_TEXT_FALLBACK);
  });

  it('非字符串 message / null 一律按空串（`message.orEmpty()`）', () => {
    expect(failureMessageForError({ message: 42 })).toBe(KT_TEXT_FALLBACK);
    expect(failureMessageForError(null)).toBe(KT_TEXT_FALLBACK);
    expect(failureMessageForError(undefined)).toBe(KT_TEXT_FALLBACK);
  });

  it('单入口按 `typeof` 分派两个 Kotlin 重载（面板传的是 String）', () => {
    expect(failureMessage('boom')).toBe('boom');
    expect(failureMessage(ioError('reset'))).toBe(KT_ERROR_IO);
    expect(KT_ERROR_IO).toBe(IO_INTERRUPTED_FAILURE);
    const panelStyle = failureMessage('ENOSPC: no space left');
    expect(panelStyle).toBe(KT_TEXT_STORAGE);
  });
});
