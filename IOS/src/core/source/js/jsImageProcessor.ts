/**
 * Android source: `com.example.source.js.JsImageProcessor.kt`（1.6.9，59 行）
 *
 * **1.6.9 把 key 从 `url` 改成 `(url, sourceScope)`** —— 这是真实的功能修正：
 * 同一个图片 URL 在不同书源下可能被不同脚本以不同方式搅乱（尤其 MangaDex 的
 * `covers/...` 与各镜像站共用路径），只按 url 建索引会让后注册的源覆盖前者，
 * 于是「A 源能看的图在 B 源里变成花屏」。
 *
 * Platform adaptations:
 * - `java.util.concurrent.ConcurrentHashMap` → `Map`（JS 单线程；`object JsImageProcessor`
 *   单例落成模块级命名空间）
 * - `engine.transformImageBlocking` 在 TS 侧是异步的 → `transform` 返回 `Promise`
 * - `android.util.Log` → `JsLog`（`jsPlatform.ts`）
 * - `ByteArray` → `Uint8Array`
 * - `runtime` 类型用最小结构端口（避免与 `jsSourceEngine.ts` 循环 import）
 */

import { JsLog } from './jsPlatform';
import { parseImportedMediaReference } from './importedComicSourceNetwork';

/** The one method `JsImageProcessor` needs from `JsSourceEngine`. */
export interface ImageTransformEngine {
  transformImageBlocking(code: string, input: Uint8Array): Promise<Uint8Array | null>;
}

/** Kotlin `data class Entry(engine, code)`。 */
interface Entry {
  readonly engine: ImageTransformEngine;
  readonly code: string;
}

/**
 * Kotlin `private data class ImageKey(val url: String, val sourceScope: String?)`。
 *
 * 用 `\u0000` 当分隔符而不是 `:` 或 `|` —— URL 本身可能含这两种字符，
 * 但 `\u0000` 在合法 URL 里不可能出现，所以拼出来的 key 与
 * `(url, sourceScope)` 二元组一一对应。
 */
function imageKey(url: string, sourceScope: string | null): string {
  const media = parseImportedMediaReference(url);
  if (media !== null) return `${media.url}\u0000${media.scope}`;
  return `${url}\u0000${sourceScope ?? '\u0001'}`;
}

const entries = new Map<string, Entry>();

/**
 * Kotlin `fun register(url, engine, code, sourceScope = null)`（1.6.9 L21-27）：
 *
 * ```kotlin
 * val key = ImageKey(url, sourceScope)
 * if (code.isNullOrBlank()) { entries.remove(key) } else { entries[key] = Entry(engine, code) }
 * ```
 *
 * `code` 为空是**撤销登记**（不是登记一个空变换）—— 上游脚本站点关闭后重新初始化时
 * 会传 `null`，若登记成空串，`hasTransform` 会一直返回 `true`，图片会被
 * 「变换」成空而白屏。
 */
export function register(
  url: string,
  engine: ImageTransformEngine,
  code: string | null | undefined,
  sourceScope: string | null = null,
): void {
  const key = imageKey(url, sourceScope);
  if (code === null || code === undefined || code.trim() === '') {
    entries.delete(key);
  } else {
    entries.set(key, { engine, code });
  }
}

/** Kotlin `fun unregister(url, sourceScope = null)`（1.6.9 L29-31）。 */
export function unregister(url: string, sourceScope: string | null = null): void {
  entries.delete(imageKey(url, sourceScope));
}

export function unregisterScope(scope: string): void {
  for (const key of entries.keys()) if (key.endsWith(`\u0000${scope}`)) entries.delete(key);
}

/** Scrambled pages must never be displayed before their complete-image transform. */
export function hasTransform(url: string, sourceScope: string | null = null): boolean {
  return entries.has(imageKey(url, sourceScope));
}

/** 同步执行（拦截器/下载器都在 IO 线程），失败时返回 null 表示保持原图。 */
export async function transform(
  url: string,
  bytes: Uint8Array,
  sourceScope: string | null = null,
): Promise<Uint8Array | null> {
  const entry = entries.get(imageKey(url, sourceScope));
  if (entry === undefined) return null;
  JsLog.i('JsImageProcessor', `transform found for ${url.slice(0, 80)}`);
  try {
    return await entry.engine.transformImageBlocking(entry.code, bytes);
  } catch (e) {
    JsLog.w('JsImageProcessor', `transform failed: ${url}`, e);
    return null;
  }
}

/** Kotlin `fun clear()`。 */
export function clear(): void {
  entries.clear();
}

/** Kotlin `object JsImageProcessor` call-site namespace. */
export const JsImageProcessor = { register, unregister, unregisterScope, hasTransform, transform, clear };
