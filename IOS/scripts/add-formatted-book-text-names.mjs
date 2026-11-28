/**
 * 给 `formattedBookText.ts` 补上 8 个与 `FormattedBookText.kt:75-80/158-159`
 * **同名的导出**。
 *
 * 背景：这 8 个符号的值早已存在（`HTML_FORMAT_RULE` / `BOOK_IMAGE_TOKEN` / …），
 * 但名字是 UPPER_SNAKE，Kotlin 是 camelCase。上一轮 `parityLedger.mjs` 的 S3
 * 「改名即 port」把 `htmlFormatRule → HTML_FORMAT_RULE` 判成已移植，
 * 于是「Kotlin 有 htmlFormatRule、iOS 没有同名符号」这件事被掩盖了。
 *
 * 删掉 S3 后它们如实暴露为 gap。这里补同名导出 —— **值同源**，不引入第二份真相。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const file = path.join(root, 'src', 'core', 'data', 'formattedBookText.ts');
const WRITE = process.argv.includes('--write');

const ANCHOR = [
  "const TABLE_CELLS: ReadonlySet<string> = new Set(['td', 'th']);",
  "const COMPACT_BLOCKS: ReadonlySet<string> = new Set(['li', 'tr', 'thead', 'tbody', 'tfoot']);",
].join('\n');

const ADDITION = [
  '',
  '/* ===========================================================================',
  ' * FormattedBookText.kt 的**同名导出**',
  ' *',
  ' * 下面 8 个符号在 Kotlin（FormattedBookText.kt:75-80 / :158-159）里是',
  ' * private val / private val setOf(...)。本文件原本只有 UPPER_SNAKE 命名的副本，',
  ' * 靠 parityLedger.mjs 的 S3「改名即 port」才在账目上算「已移植」。',
  ' * 2026-11-24 删除 S3 后它们成为真实 gap —— 这里补同名导出（指向同一份值）。',
  ' * =========================================================================== */',
  '',
  '/** FormattedBookText.kt:75 htmlFormatRule = Regex("([^{}]+)\\\\{([^{}]+)\\\\}") */',
  'export const htmlFormatRule: RegExp = HTML_FORMAT_RULE;',
  '',
  '/** FormattedBookText.kt:76 bookImageToken = Regex("\\\\[IMG:[^]]+]") */',
  'export const bookImageToken: RegExp = BOOK_IMAGE_TOKEN;',
  '',
  '/** FormattedBookText.kt:77 horizontalSpace = Regex("[\\\\t\\\\n\\\\r\\\\u000c ]+") */',
  'export const horizontalSpace: RegExp = HORIZONTAL_SPACE;',
  '',
  '/** FormattedBookText.kt:78 cssComment = Regex("/\\\\*.*?\\\\*/", DOT_MATCHES_ALL) */',
  'export const cssComment: RegExp = CSS_COMMENT;',
  '',
  '/** FormattedBookText.kt:79 cssDisplayNone = Regex("(?i)(?:^|;)\\\\s*display\\\\s*:\\\\s*none\\\\b") */',
  'export const cssDisplayNone: RegExp = CSS_DISPLAY_NONE;',
  '',
  '/** FormattedBookText.kt:80 cssWritingMode = Regex("(?i)…writing-mode\\\\s*:\\\\s*(…)\\\\b") */',
  'export const cssWritingMode: RegExp = CSS_WRITING_MODE;',
  '',
  '/** FormattedBookText.kt:158 tableCells = setOf("td", "th") */',
  'export const tableCells: ReadonlySet<string> = TABLE_CELLS;',
  '',
  '/** FormattedBookText.kt:159 compactBlocks = setOf("li", "tr", "thead", "tbody", "tfoot") */',
  'export const compactBlocks: ReadonlySet<string> = COMPACT_BLOCKS;',
  '',
].join('\n');

const text = fs.readFileSync(file, 'utf8');
if (text.includes('export const htmlFormatRule')) {
  console.log('SKIP 已存在同名导出');
  process.exit(0);
}
if (!text.includes(ANCHOR)) {
  console.error('MISS 未找到锚点 TABLE_CELLS/COMPACT_BLOCKS');
  process.exit(1);
}

const next = text.replace(ANCHOR, ANCHOR + '\n' + ADDITION);
if (next === text) {
  console.error('MISS 替换未生效');
  process.exit(1);
}
if (WRITE) {
  fs.writeFileSync(file, next, 'utf8');
  console.log('OK   已补 8 个同名导出');
} else {
  console.log('（未加 --write，未落盘）');
}
