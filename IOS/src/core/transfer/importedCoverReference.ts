/** Android's portable format stores source covers as HTTP(S) URLs. Restore
 * the owning iOS scope before a remote cover can reach an image view. */

import { importedMediaScope, isImportedComicSourceId } from '@core/source/js/importedComicSources';
import {
  createImportedMediaReference,
  isImportedMediaReference,
  parseImportedMediaReference,
} from '@core/source/js/importedComicSourceNetwork';
import type { PortableRow } from './portableFormat';

const coverColumns = ['coverUrl', 'coverUri'] as const;

/**
 * 由行主 `sourceId` 推出导入源作用域：`js_import_<32hex>` → `import_<32hex>`。
 * 非导入源（含 `js_<其他 key>`）一律 `null`。
 */
export function importedCoverSourceScope(sourceId: unknown): string | null {
  if (typeof sourceId !== 'string' || !isImportedComicSourceId(sourceId)) return null;
  return importedMediaScope(sourceId.slice('js_'.length));
}

/** 解析受限引用；畸形引用（或不是引用）返回 `null`，不抛错。 */
function importedMediaOf(value: string): { scope: string; url: string } | null {
  try {
    return parseImportedMediaReference(value);
  } catch {
    return null;
  }
}

/**
 * 导出方向：受限引用 → 普通 `http(s)` URL（Android 基准的便携形态）。
 * 其余情况（非导入源、作用域不符、本地路径、非字符串）原样返回。
 */
export function portableCoverValue(
  sourceId: unknown,
  value: string | number | null,
): string | number | null {
  if (typeof value !== 'string') return value;
  const scope = importedCoverSourceScope(sourceId);
  if (scope === null) return value;
  const media = importedMediaOf(value);
  return media !== null && media.scope === scope ? media.url : value;
}

/**
 * 导入方向：普通 `http(s)` URL → 挂回本行作用域的受限引用。
 *
 * 返回 `null` 表示「不能安全落库」：URL 过不了导入源策略（内网/`localhost`/
 * 带 userinfo 等，`createImportedMediaReference` 已拦）。此时宁可没有封面，
 * 也不把裸 URL 交给浏览器 —— 那正是这个作用域要防的事。
 */
export function restoredCoverValue(
  sourceId: unknown,
  value: string | number | null,
): string | number | null {
  if (typeof value !== 'string' || value === '') return value;
  const scope = importedCoverSourceScope(sourceId);
  if (scope === null) return value;
  // Normalize URL parser whitespace before recognizing network-like forms.
  const normalized = value.replace(/\p{Cc}/gu, '').trim();
  if (isImportedMediaReference(normalized)) {
    return importedMediaOf(normalized)?.scope === scope ? normalized : null;
  }
  if (/^[\\/]{2}/.test(normalized)) return createImportedMediaReference(scope, 'https:' + normalized);
  if (/^https?:/i.test(normalized)) return createImportedMediaReference(scope, normalized);
  if (/^[a-z][a-z\d+.-]*:/i.test(normalized) && !normalized.startsWith('file://')) return null;
  return value;
}

function convertCoverRow(row: PortableRow, convert: (sourceId: unknown, value: string | number | null) => string | number | null): PortableRow {
  let output: PortableRow | null = null;
  for (const key of coverColumns) {
    if (!Object.hasOwn(row, key)) continue;
    const value = row[key] ?? null;
    const converted = convert(row.sourceId, value);
    if (converted === value) continue;
    output ??= { ...row };
    output[key] = converted;
  }
  return output ?? row;
}

/** 导出：把本行拥有的受限封面引用还原成便携 URL；无变化时返回原对象。 */
export function portableCoverRow(row: PortableRow): PortableRow {
  return convertCoverRow(row, portableCoverValue);
}

/** 导入：把便携 URL 挂回本行作用域；无变化时返回原对象。 */
export function restoredCoverRow(row: PortableRow): PortableRow {
  return convertCoverRow(row, restoredCoverValue);
}
