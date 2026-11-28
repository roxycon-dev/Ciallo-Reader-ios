/**
 * Kotlin → TS map
 * ──────────────
 * 权威源：`novel-reader/app/src/main/java/com/example/ui/help/LibraryHelpBottomSheet.kt`
 * L300-331（「清除下载临时文件」快捷卡）。原文：
 *
 * ```
 * val dlDir = File(context.filesDir, "downloads")
 * val cutoff = System.currentTimeMillis() - 30 * 60_000L
 * val stale = dlDir.listFiles { f -> f.isFile && f.name.endsWith(".tmp") && f.lastModified() < cutoff }
 *     ?.toList() ?: emptyList()
 * stale.forEach { runCatching { it.delete() } }
 * if (stale.isNotEmpty()) "已清除 ${stale.size} 个下载临时文件" else tr("没有可清理的下载临时文件")
 * ```
 *
 * 逐条对应关系：
 *   `File(context.filesDir, "downloads")` → `joinDownloadsDir(filesDir)`，`DOWNLOAD_DIR_NAME`
 *   30 分钟窗口                         → `STALE_TEMP_AGE_MS` / `isStaleDownloadTemp()`
 *   `f.name.endsWith(".tmp")`           → `DOWNLOAD_TEMP_SUFFIX`
 *   `f.isFile`                          → `lastModified()` 抛错即视为非普通文件（见下方偏差）
 *   `stale.forEach { runCatching { delete } }` → 单条删除失败不影响其余、不影响计数
 *   计数用的是 `stale.size`（**列表长度**，不是删除成功数）—— 端口保持一致
 *
 * 行为偏差（可复现，且不影响删除集合）
 * ──────────────────────────────────
 *  * 平台 `FileSystemApi` 没有 `isFile`：`list()` 只给名字。这里用
 *    `lastModified()` 的成败当判据（iOS 的 `stat` 对目录返回 `type: 'directory'`，
 *    内存 mock 对目录直接抛错）。判不出的条目会被跳过 —— 与 Kotlin 的 `f.isFile` 过滤
 *    同向（保守），仅在「目录恰好带 mtime」时多跳过一个本也不该删的条目。
 *  * `lastModified` 在端口里是**可选**能力；宿主不提供时窗口判定无法进行，整个扫描返回 0
 *    （不会退化成「删除所有 .tmp」这种更危险的行为）。
 *
 * 纯度：`src/core/**` 不得 import React / DOM / Capacitor —— 这里只依赖注入进来的文件系统
 * 端口（`StaleTempFileSystem`），平台接线放在 UI 组件里。
 */

/** Kotlin L308 `File(context.filesDir, "downloads")` 的目录名。 */
export const DOWNLOAD_DIR_NAME = 'downloads';
/** Kotlin L309 `30 * 60_000L` —— 只清 30 分钟前的旧临时文件。 */
export const STALE_TEMP_AGE_MS = 30 * 60_000;
/** Kotlin L310 `f.name.endsWith(".tmp")`。 */
export const DOWNLOAD_TEMP_SUFFIX = '.tmp';

/** 扫描所需的最小文件系统端口（`@platform/interfaces` 的 `FileSystemApi` 子集）。 */
export interface StaleTempFileSystem {
  list(dir: string): Promise<string[]>;
  /** `java.io.File.lastModified()` / `Filesystem.stat().mtime`；缺失则该条目被跳过。 */
  lastModified?(path: string): Promise<number>;
  delete(path: string): Promise<void>;
}

/** 结尾不带 `/` 的路径拼接（平台端口一律用相对路径 + `/`）。 */
function joinPath(parent: string, child: string): string {
  if (parent === '') return child;
  return parent.endsWith('/') ? `${parent}${child}` : `${parent}/${child}`;
}

/** `filesDir/downloads`。 */
export function joinDownloadsDir(filesDir: string): string {
  return joinPath(filesDir, DOWNLOAD_DIR_NAME);
}

/**
 * `f.name.endsWith(".tmp") && f.lastModified() < cutoff`
 * （`f.isFile` 由调用方通过「能否取到 lastModified」保证）。
 */
export function isStaleDownloadTemp(name: string, lastModified: number, now: number): boolean {
  if (!name.endsWith(DOWNLOAD_TEMP_SUFFIX)) return false;
  return lastModified < now - STALE_TEMP_AGE_MS;
}

/**
 * 列出 `filesDir/downloads` 里 30 分钟前的 `*.tmp`，逐个删除（失败不影响其余），
 * 返回**列出的**条目数（Kotlin `stale.size`）。
 *
 * `now` 可注入，测试因此不必依赖真实时钟。
 */
export async function clearStaleDownloadTemps(
  fs: StaleTempFileSystem,
  filesDir: string,
  now: number = Date.now(),
): Promise<number> {
  if (typeof fs.lastModified !== 'function') return 0;
  const dir = joinDownloadsDir(filesDir);

  let names: string[] = [];
  try {
    names = await fs.list(dir);
  } catch {
    // Kotlin: `dlDir.listFiles { … } ?.toList() ?: emptyList()` —— 目录不存在即空列表。
    return 0;
  }

  const stale: string[] = [];
  for (const name of names) {
    const path = joinPath(dir, name);
    let mtime: number;
    try {
      mtime = await fs.lastModified(path);
    } catch {
      // 取不到修改时间 ⇒ 不是普通文件（或宿主不提供 mtime）⇒ 跳过。
      continue;
    }
    if (isStaleDownloadTemp(name, mtime, now)) stale.push(path);
  }

  // Kotlin `stale.forEach { runCatching { it.delete() } }` —— 逐条吞掉异常。
  for (const path of stale) {
    try {
      await fs.delete(path);
    } catch {
      // 单个文件删不掉不影响其余，也不影响计数（Kotlin 计数用 stale.size）。
    }
  }

  return stale.length;
}

/**
 * Kotlin L312 / L311 的两条 toast 文案。带计数的第一条在 Kotlin 里是**裸字符串**
 * （未经 `tr()`），第二条走 `tr()` —— 原样保留这个不对称。
 */
export function staleTempsClearedMessage(count: number): string {
  return `已清除 ${String(count)} 个下载临时文件`;
}

export function noStaleTempsMessage(): string {
  return '没有可清理的下载临时文件';
}
