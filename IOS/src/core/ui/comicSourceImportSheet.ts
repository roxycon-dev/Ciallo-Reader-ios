/**
 * `ui/source/ComicSourceImportSheet.kt`（Android 1.6.9，96 行）—— 漫画源导入预览面板。
 *
 * 它是 `ImportedComicSources.inspect()` 的**呈现层**：拿到一批 `Candidate` 后
 * 让用户勾选、再一次性 `onInstall(selected)`。三条不可省的交互语义：
 *
 * 1. **默认勾选 = 「没装过的、且不在现有源里的」**
 *    ```kotlin
 *    var selected by remember(candidates) {
 *        mutableStateOf(candidates.filter { it.installedVersion == null }
 *            .mapNotNull { it.definition?.id }.filterNot(existing::containsKey).toSet())
 *    }
 *    ```
 *    三条过滤缺一不可：解析失败的候选（`definition == null`）没有 id；
 *    已装的同版本默认不重装；已被其他源占用的 id 也要排除。
 * 2. **详情行的三级分支**：解析失败 → 红字错误；已装 → 「替换现有版本 x → y」；
 *    否则 → `key · version`。已装版本的来源有两处（`candidate.installedVersion`
 *    优先，其次是 `existing[id] as? JsComicSource` 的 version）。
 * 3. **忙态与按钮互斥**：`busy` 时只显示进度 + `正在识别 / 正在导入`，
 *    底部「导入所选（n）」按钮整个不渲染；`selected` 为空时按钮 disabled。
 */
import { tr } from '@core/i18n';
import {
  MAX_BATCH,
  type ImportedSourceCandidate,
} from '@core/source/js/importedComicSources';

/**
 * `L41-45` 的默认勾选集合：
 *
 * ```kotlin
 * candidates.filter { it.installedVersion == null }
 *     .mapNotNull { it.definition?.id }.filterNot(existing::containsKey).toSet()
 * ```
 *
 * `existing` 是**已安装的全部书源**（仓库源 + 本地源），键是 source id。
 * `definition.id` 在 Kotlin 侧是 `Definition.id` 的 getter，值等于
 * `importedSourceId(key)`。
 */
export function defaultImportSelection(
  candidates: readonly ImportedSourceCandidate[],
  existing: ReadonlySet<string>,
  idOf: (candidate: ImportedSourceCandidate) => string | null,
): ReadonlySet<string> {
  const selected = new Set<string>();
  for (const candidate of candidates) {
    if (candidate.installedVersion !== null) continue;
    const id = idOf(candidate);
    if (id === null) continue;
    if (existing.has(id)) continue;
    selected.add(id);
  }
  return selected;
}

/** `L68-77` 详情行的三级分支结果。 */
export type ImportCandidateDetail =
  | { readonly kind: 'error'; readonly text: string }
  | { readonly kind: 'replace'; readonly text: string }
  | { readonly kind: 'fresh'; readonly text: string };

/**
 * `L67-75`：
 *
 * ```kotlin
 * val installedVersion = candidate.installedVersion
 *     ?: (definition?.let { existing[it.id] } as? JsComicSource)?.version
 * val detail = when {
 *     definition == null -> candidate.error.orEmpty()
 *     installedVersion != null -> "${tr("替换现有版本")} $installedVersion → ${definition.version}"
 *     else -> "${definition.key} · ${definition.version}"
 * }
 * ```
 *
 * 「已装版本」的两个来源有优先级：**候选自带的 `installedVersion` 优先**，
 * 其次是现有源对象的 `version`。后者是为「本地源被别的入口装上、但 inspect
 * 时没回填 installedVersion」的情况兜底。
 */
export function importCandidateDetail(
  candidate: ImportedSourceCandidate,
  definition: { readonly id: string; readonly key: string; readonly version: string } | null,
  existingVersion: string | null,
): ImportCandidateDetail {
  if (definition === null) {
    return { kind: 'error', text: candidate.error ?? '' };
  }
  const installedVersion = candidate.installedVersion ?? existingVersion;
  if (installedVersion !== null) {
    return {
      kind: 'replace',
      text: `${tr('替换现有版本')} ${installedVersion} → ${definition.version}`,
    };
  }
  return { kind: 'fresh', text: `${definition.key} · ${definition.version}` };
}

/** `L56` 顶部说明文案。 */
export const COMIC_IMPORT_TRUST_NOTICE = '仅安装你信任的 Venera 兼容脚本。';

/** `L37` 忙态两段文案（`candidates.isEmpty()` 决定显示哪一句）。 */
export function comicImportBusyText(candidateCount: number): string {
  return candidateCount === 0 ? tr('正在识别 JS 文件…') : tr('正在导入漫画源…');
}

/** `L81-84` 溢出提示：`if (preview.overflow > 0)` 才出现。 */
export function comicImportOverflowText(overflow: number): string | null {
  if (overflow <= 0) return null;
  // Kotlin `tr("每次最多导入 20 个，另有 %d 个未检查").format(preview.overflow)`
  return `${String(MAX_BATCH)} 个之外另有 ${String(overflow)} 个未检查（每次最多导入 ${String(MAX_BATCH)} 个）`;
}

/** `L88-92` 底部按钮：`tr("导入所选（%d）").format(selected.size)`。 */
export function comicImportButtonLabel(selectedCount: number): string {
  return `导入所选（${String(selectedCount)}）`;
}

/** `L91 enabled = selected.isNotEmpty()`。 */
export function comicImportButtonEnabled(selectedCount: number): boolean {
  return selectedCount > 0;
}

/** `L32-36 ComicSourceImportSheet(preview, existing, onDismiss, onInstall)` 的入参。 */
export interface ComicSourceImportSheet {
  readonly candidates: readonly ImportedSourceCandidate[];
  /** `preview.busy` —— 忙态时只显示进度。 */
  readonly busy: boolean;
  /** `preview.overflow` —— 超出 20 个未检查的数量。 */
  readonly overflow: number;
  readonly onDismiss: () => void;
  readonly onInstall: (selected: ReadonlySet<string>) => void;
}

/** `L38 tr("导入漫画源")` —— 面板标题。 */
export const COMIC_SOURCE_IMPORT_SHEET_TITLE = '导入漫画源';

/**
 * `L33-35` 的 `WenkuActionSheet` 参数：`dismissEnabled = !preview.busy`。
 *
 * 忙态不许关面板 —— 否则用户以为取消了，安装其实还在后台跑。
 */
export function comicImportDismissEnabled(busy: boolean): boolean {
  return !busy;
}

/** `L51` 每个候选一个 `HorizontalDivider`，但**第一个之前不画**（`if (index != 0)`）。 */
export function comicImportShowDivider(index: number): boolean {
  return index !== 0;
}
