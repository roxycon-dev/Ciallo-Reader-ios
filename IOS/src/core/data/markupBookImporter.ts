/**
 * `data/MarkupBookImporter.kt`（100 行）→ `src/core/data/markupBookImporter.ts`。
 *
 * Markdown / HTML 单文件书的导入：嗅探编码 → （可选）Markdown 渲染成 HTML →
 * `readBookHtml` 抽正文 → 分章 → 落库。
 *
 * Kotlin → TS 映射
 * ────────────────
 *   L14-16  `markdownExtensions` / `markdownParser` / `markdownRenderer` → `MARKDOWN_EXTENSIONS` + `renderBookMarkdown`
 *   L18-45  `importMarkupBook(context, uri, fileName, dao, markdown)`     → `importMarkupBook`
 *   L25     `readImportBytes(16 * 1024 * 1024)`                          → `MARKUP_IMPORT_LIMIT`
 *   L26     `CharsetSniffer.detect(bytes.copyOf(min(size, 262_144)), size <= 262_144)` → `MARKUP_SNIFF_LIMIT`
 *   L27     `String(bytes, charset).removePrefix("\uFEFF")`              → `decodeMarkupBytes`
 *   L28-32  `title = document.title().ifBlank { h1 }.ifBlank { fileName.substringBeforeLast('.') }`
 *   L33     `readBookHtml(html)` + `require(text.text.isNotBlank())`
 *   L34-40  `dao.insertBook / text.chapters(id, 0, title) / insertChapters / updateBook`
 *   L47     `renderBookMarkdown(text)`
 *   L49-99  `recognizeBookMarkup(uri, fileName)`                          → `recognizeBookMarkup`
 *   L66     `String(header, 60, 8, US_ASCII) == "BOOKMOBI"`              → `MARKUP_PALMDOC_OFFSET`
 *   L68-70  `<FictionBook` / `<?xml` + `<FictionBook` / `<!doctype html` / `<html`
 *   L71     `size < 4 || header[0] != 80 || header[1] != 75`（`P` `K`）
 *   L88      `ArchiveBudget(8MiB, 24MiB, 64)` + `repeat(64)`
 *
 * 三处只有读原文才会注意到的细节
 * ──────────────────────────────
 * 1. **`CharsetSniffer.detect` 的第二个参数是「要不要把 BOM 当证据」**（L26
 *    `bytes.size <= 262_144`）：文件大到被截断时 BOM 一定还在，但 `detect` 的
 *    「UTF-16 启发」需要整文件样本才敢下结论，所以只在**没截断**时才允许启发。
 * 2. **标题的三级回落顺序**是 `document.title()` → 第一个 `h1` 的 `text()` →
 *    文件名去扩展名。注意 `Document.title()` 取的是 `<title>` 元素，不是 `h1`。
 * 3. **`recognizeBookMarkup` 的扩展名白名单里 `txt/zip/bin/""` 是 `Unit`**（继续嗅探），
 *    其余未知扩展名**直接 `return null`**（不再读文件）—— 少这个 `else` 会把 .pdf
 *    也当未知格式去读 1KB 头再做无谓判断。
 */
import { formattedBookChapters, readBookHtml } from './formattedBookText';
import type { FormattedBookText } from './formattedBookText';
import { bytesInputStream, readImportBytes } from './importSafety';
import { decodeWithCharset, detect } from '../parser/charsetSniffer';
import { parseHtmlDocument } from '../source/zlibrary/parser/htmlDocument';
import { readZipCentralDirectory } from './downloadFileValidator';

/** L25 `readImportBytes(16 * 1024 * 1024)`。 */
export const MARKUP_IMPORT_LIMIT = 16 * 1024 * 1024;
/** L26 `bytes.copyOf(minOf(bytes.size, 262_144))`。 */
export const MARKUP_SNIFF_LIMIT = 262_144;
/** L66 `String(header, 60, 8, US_ASCII) == "BOOKMOBI"` 的偏移。 */
export const MARKUP_PALMDOC_OFFSET = 60;
/** L88 `ArchiveBudget(8L * 1024 * 1024, 24L * 1024 * 1024, 64)`。 */
export const MARKUP_ZIP_BUDGET = { entryLimit: 8 * 1024 * 1024, totalLimit: 24 * 1024 * 1024, entries: 64 } as const;
/** L61 `ByteArray(1024)`。 */
export const MARKUP_HEADER_SIZE = 1024;

/** L14-16 的 GFM 表格 + 删除线扩展（commonmark 的两个 extension）。 */
export const MARKDOWN_EXTENSIONS = ['tables', 'strikethrough'] as const;

/** 导入结果（Kotlin `Result<Book>` 的投影：成功必须带 book）。 */
export type MarkupImportResult =
  | { readonly ok: true; readonly book: MarkupBookRow }
  | { readonly ok: false; readonly error: Error };

/** `Book` 的落库行（只保留导入用到的四列）。 */
export interface MarkupBookRow {
  readonly id: number;
  readonly title: string;
  readonly filePath: string;
  readonly totalChapters: number;
}

/** `Chapter` 的落库行（`formattedBookChapters` 的输出）。 */
export interface MarkupChapterRow {
  readonly bookId: number;
  readonly chapterIndex: number;
  readonly title: string;
  readonly content: string;
  readonly formatting: string | null;
  readonly writingMode: string | null;
}

/** Kotlin `BookDao` 的三个方法。 */
export interface MarkupBookDao {
  insertBook(book: { readonly title: string; readonly filePath: string }): Promise<number>;
  insertChapters(chapters: readonly MarkupChapterRow[]): Promise<void>;
  updateBook(book: MarkupBookRow): Promise<void>;
}

/** 导入源（`uri` + `DISPLAY_NAME` 的替身）。 */
export interface MarkupBookSource {
  readonly name: string;
  readonly bytes: Uint8Array;
}

/**
 * L26-27 `CharsetSniffer.detect(bytes.copyOf(minOf(bytes.size, 262_144)), bytes.size <= 262_144)`
 * → `String(bytes, charset).removePrefix("\uFEFF")`.
 *
 * Order matters: the charset is sniffed from a **sample** (with the second argument telling
 * the sniffer whether that sample is the whole file) and then used to decode the **whole**
 * file. Re-sniffing the full buffer — as an earlier port did — is a different function on
 * two counts: `detect` would see the untruncated bytes (changing the `endOfInput` decision)
 * and, on a file whose 256 KiB head and tail disagree, it can return a different charset
 * than the sample did.
 */
export function decodeMarkupBytes(bytes: Uint8Array): string {
  const complete = bytes.length <= MARKUP_SNIFF_LIMIT;
  const sample = bytes.subarray(0, Math.min(bytes.length, MARKUP_SNIFF_LIMIT));
  const charset = detect(sample, complete);
  const text = decodeWithCharset(bytes, charset);
  return text.startsWith('\uFEFF') ? text.slice(1) : text;
}

/** L30-32 三级标题回落。 */
export function markupTitle(html: string, fileName: string): string {
  const htmlDocument = parseHtmlDocument(html);
  const fromTitle = htmlDocument.title();
  if (fromTitle.trim() !== '') return fromTitle;
  const heading = htmlDocument.selectFirst('h1');
  const fromHeading = heading === null ? '' : heading.text();
  if (fromHeading.trim() !== '') return fromHeading;
  const dot = fileName.lastIndexOf('.');
  return dot < 0 ? fileName : fileName.slice(0, dot);
}

export async function parseMarkupBook(
  file: MarkupBookSource,
  markdown: boolean,
): Promise<{ title: string; text: FormattedBookText }> {
  const bytes = await readImportBytes(bytesInputStream(file.bytes), MARKUP_IMPORT_LIMIT);
  const source = decodeMarkupBytes(bytes);
  const html = markdown ? renderBookMarkdown(source) : source;
  const title = markupTitle(html, file.name);
  const text = readBookHtml(html);
  if (text.text.trim() === '') throw new Error('require failed: text.text.isNotBlank()');
  return { title, text };
}

/**
 * L18-45 `importMarkupBook(...)`。
 *
 * 顺序即 Kotlin 的顺序：读字节 → 嗅探编码 → 去 BOM →（Markdown 渲染）→ 标题 →
 * `readBookHtml` → 非空断言 → `insertBook` → 分章 → `insertChapters` → `updateBook`。
 */
export async function importMarkupBook(input: {
  readonly source: MarkupBookSource;
  readonly dao: MarkupBookDao;
  readonly markdown: boolean;
}): Promise<MarkupImportResult> {
  try {
    const { title, text } = await parseMarkupBook(input.source, input.markdown);
    const initial = { title, filePath: input.source.name };
    const id = await input.dao.insertBook(initial);
    const chapters: MarkupChapterRow[] = formattedBookChapters(text, id, 0, title).map((chapter) => ({
      bookId: chapter.bookId,
      chapterIndex: chapter.chapterOrder,
      title: chapter.title,
      content: chapter.content,
      formatting: chapter.formatting ?? null,
      writingMode: chapter.writingMode ?? null,
    }));
    await input.dao.insertChapters(chapters);
    const book: MarkupBookRow = { id, title, filePath: input.source.name, totalChapters: chapters.length };
    await input.dao.updateBook(book);
    return { ok: true, book };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error : new Error(String(error)) };
  }
}

/* ══════════════════ L47 `renderBookMarkdown(text)` ══════════════════ */

/**
 * commonmark + GFM（tables / strikethrough）的等价渲染器。
 *
 * 输出风格与 commonmark 的 `HtmlRenderer` 对齐：块级元素之间 `\n`，段落包 `<p>…</p>`，
 * 代码块 `<pre><code class="language-x">`，表格 `<table><thead><tr><th align>`。
 */
export function renderBookMarkdown(text: string): string {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const out: string[] = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index] ?? '';
    if (line.trim() === '') {
      index += 1;
      continue;
    }
    // 围栏代码块
    const fence = /^(\s*)(`{3,}|~{3,})\s*([^\s`]*)\s*$/.exec(line);
    if (fence !== null) {
      const marker = fence[2] ?? '```';
      const language = fence[3] ?? '';
      const body: string[] = [];
      index += 1;
      while (index < lines.length && !(lines[index] ?? '').trimStart().startsWith(marker)) {
        body.push(lines[index] ?? '');
        index += 1;
      }
      index += 1;
      const attr = language === '' ? '' : ` class="language-${escapeHtml(language)}"`;
      out.push(`<pre><code${attr}>${escapeHtml(body.join('\n'))}${body.length > 0 ? '\n' : ''}</code></pre>`);
      continue;
    }
    // ATX 标题
    const atx = /^(#{1,6})\s+(.*)$/.exec(line);
    if (atx !== null) {
      const level = (atx[1] ?? '#').length;
      out.push(`<h${String(level)}>${renderInline((atx[2] ?? '').trim())}</h${String(level)}>`);
      index += 1;
      continue;
    }
    // Setext 标题（下一行全是 = 或 -）
    const next = lines[index + 1] ?? '';
    if (/^=+\s*$/.test(next)) {
      out.push(`<h1>${renderInline(line.trim())}</h1>`);
      index += 2;
      continue;
    }
    if (/^-{2,}\s*$/.test(next) && line.trim() !== '') {
      out.push(`<h2>${renderInline(line.trim())}</h2>`);
      index += 2;
      continue;
    }
    // 水平线
    if (/^\s*([-*_])\s*(\1\s*){2,}$/.test(line)) {
      out.push('<hr />');
      index += 1;
      continue;
    }
    // GFM 表格：表头行 + 分隔行
    if (line.includes('|') && /^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)+\|?\s*$/.test(next)) {
      const header = splitTableRow(line);
      const aligns = splitTableRow(next).map((cell) => {
        const left = cell.startsWith(':');
        const right = cell.endsWith(':');
        return left && right ? 'center' : right ? 'right' : left ? 'left' : null;
      });
      index += 2;
      const rows: string[][] = [];
      while (index < lines.length) {
        const row = lines[index] ?? '';
        if (row.trim() === '' || !row.includes('|')) break;
        rows.push(splitTableRow(row));
        index += 1;
      }
      const head = header
        .map((cell, at) => `<th${alignAttr(aligns[at] ?? null)}>${renderInline(cell)}</th>`)
        .join('');
      const body = rows
        .map(
          (cells) =>
            `<tr>${cells
              .map((cell, at) => `<td${alignAttr(aligns[at] ?? null)}>${renderInline(cell)}</td>`)
              .join('')}</tr>`,
        )
        .join('\n');
      out.push(`<table>\n<thead>\n<tr>${head}</tr>\n</thead>\n<tbody>\n${body}\n</tbody>\n</table>`);
      continue;
    }
    // 引用
    if (/^\s*>/.test(line)) {
      const body: string[] = [];
      while (index < lines.length && /^\s*>/.test(lines[index] ?? '')) {
        body.push((lines[index] ?? '').replace(/^\s*>\s?/, ''));
        index += 1;
      }
      out.push(`<blockquote>\n${renderBookMarkdown(body.join('\n')).trimEnd()}\n</blockquote>`);
      continue;
    }
    // 列表
    if (/^\s*([-*+]|\d+[.)])\s+/.test(line)) {
      const rendered = renderList(lines, index);
      out.push(rendered.html);
      index = rendered.next;
      continue;
    }
    // 段落
    const paragraph: string[] = [];
    while (index < lines.length) {
      const current = lines[index] ?? '';
      if (current.trim() === '') break;
      if (/^(#{1,6})\s+/.test(current) || /^\s*>/.test(current) || /^\s*([-*+]|\d+[.)])\s+/.test(current)) break;
      if (/^(\s*)(`{3,}|~{3,})/.test(current)) break;
      paragraph.push(current);
      index += 1;
    }
    const joined = paragraph.join('\n');
    out.push(`<p>${renderInline(joined).replace(/ {2}\n/g, '<br />\n').replace(/\n/g, '\n')}</p>`);
  }
  return `${out.join('\n')}\n`;
}

function alignAttr(align: string | null): string {
  return align === null ? '' : ` align="${align}"`;
}

function splitTableRow(row: string): string[] {
  const trimmed = row.trim().replace(/^\|/, '').replace(/\|$/, '');
  return trimmed.split('|').map((cell) => cell.trim());
}

function renderList(lines: readonly string[], start: number): { readonly html: string; readonly next: number } {
  const first = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(lines[start] ?? '');
  const ordered = first !== null && /\d/.test(first[2] ?? '');
  const tag = ordered ? 'ol' : 'ul';
  const items: string[] = [];
  let index = start;
  while (index < lines.length) {
    const match = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(lines[index] ?? '');
    if (match === null) break;
    if (/\d/.test(match[2] ?? '') !== ordered) break;
    items.push(`<li>${renderInline((match[3] ?? '').trim())}</li>`);
    index += 1;
  }
  return { html: `<${tag}>\n${items.join('\n')}\n</${tag}>`, next: index };
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** 行内语法：代码 > 图片 > 链接 > 强调（与 commonmark 的优先级一致）。 */
function renderInline(value: string): string {
  const tokens: string[] = [];
  const OPEN = '\u0001';
  const CLOSE = '\u0002';
  const stash = (html: string): string => {
    tokens.push(html);
    return `${OPEN}${String(tokens.length - 1)}${CLOSE}`;
  };
  let text = value;
  text = text.replace(/`([^`]+)`/g, (_all, code: string) => stash(`<code>${escapeHtml(code)}</code>`));
  text = text.replace(/!\[([^\]]*)\]\((\S+?)(?:\s+"([^"]*)")?\)/g, (_all, alt: string, src: string, title?: string) =>
    stash(
      `<img src="${escapeHtml(src)}" alt="${escapeHtml(alt)}"${title === undefined ? '' : ` title="${escapeHtml(title)}"`} />`,
    ),
  );
  text = text.replace(/\[([^\]]+)\]\((\S+?)(?:\s+"([^"]*)")?\)/g, (_all, label: string, href: string, title?: string) =>
    stash(`<a href="${escapeHtml(href)}"${title === undefined ? '' : ` title="${escapeHtml(title)}"`}>${escapeHtml(label)}</a>`),
  );
  text = escapeHtml(text);
  text = text.replace(/~~([^~]+)~~/g, '<del>$1</del>');
  text = text.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  text = text.replace(/__([^_]+)__/g, '<strong>$1</strong>');
  text = text.replace(/\*([^*]+)\*/g, '<em>$1</em>');
  text = text.replace(/(^|[\s(])_([^_]+)_/g, '$1<em>$2</em>');
  // 还原 stash 占位（不用正则，避免控制字符规则）
  let out = '';
  let cursor = 0;
  while (cursor < text.length) {
    const open = text.indexOf(OPEN, cursor);
    if (open < 0) {
      out += text.slice(cursor);
      break;
    }
    const close = text.indexOf(CLOSE, open);
    if (close < 0) {
      out += text.slice(cursor);
      break;
    }
    out += text.slice(cursor, open);
    out += tokens[Number(text.slice(open + 1, close))] ?? '';
    cursor = close + 1;
  }
  return out;
}

/* ══════════════════ L49-99 `recognizeBookMarkup` ══════════════════ */

/** L51-58 的扩展名白名单（`null` = 不再嗅探）。 */
export function markupKindFromName(fileName: string): string | null | 'scan' {
  const dot = fileName.lastIndexOf('.');
  const extension = dot < 0 ? '' : fileName.slice(dot + 1).toLowerCase();
  switch (extension) {
    case 'epub':
      return 'epub';
    case 'docx':
      return 'docx';
    case 'md':
    case 'markdown':
    case 'mdown':
    case 'mkd':
      return 'md';
    case 'htm':
    case 'html':
    case 'xhtml':
      return 'html';
    case 'fb2':
      return 'fb2';
    case 'mobi':
    case 'azw':
    case 'azw3':
    case 'prc':
      return 'mobi';
    case 'txt':
    case 'zip':
    case 'bin':
    case '':
      return 'scan';
    default:
      return null;
  }
}

/**
 * L49-99 `recognizeBookMarkup(context, uri, fileName)`。
 *
 * 先按扩展名，再读 1024 字节头做魔数判断，最后按 ZIP 结构区分 epub / docx。
 * `scan` 才会走到魔数与 ZIP；已知扩展名直接返回。
 */
export async function recognizeBookMarkup(input: {
  readonly name: string;
  readonly bytes: Uint8Array;
}): Promise<string | null> {
  const byName = markupKindFromName(input.name);
  if (byName !== 'scan') return byName;
  const header = input.bytes.subarray(0, MARKUP_HEADER_SIZE);
  if (header.length >= MARKUP_PALMDOC_OFFSET + 8) {
    const marker = new TextDecoder('us-ascii').decode(
      header.subarray(MARKUP_PALMDOC_OFFSET, MARKUP_PALMDOC_OFFSET + 8),
    );
    if (marker === 'BOOKMOBI') return 'mobi';
  }
  const head = new TextDecoder('utf-8').decode(header).replace(/^\uFEFF/, '').trimStart();
  const lower = head.toLowerCase();
  if (lower.startsWith('<fictionbook')) return 'fb2';
  if (lower.startsWith('<?xml') && lower.includes('<fictionbook')) return 'fb2';
  if (lower.startsWith('<!doctype html') || lower.startsWith('<html')) return 'html';
  if (header.length < 4 || (header[0] ?? 0) !== 80 || (header[1] ?? 0) !== 75) return null;

  // 本地 ZIP：`P` `K` 之后按中央目录里的名字判断（等价 Kotlin 的 `ZipFile` 两条 getEntry）。
  //
  // Kotlin 有两条路径：`uri.scheme == "file"` 时用 `ZipFile(local)` 只读中央目录；否则
  // `ZipInputStream` + `repeat(64)` 顺序扫本地头。这里两个都用：中央目录优先（便宜、精确），
  // 拿不到（尾部被截断 / Zip64 locator 损坏）时退回本地头扫描 —— 也就是 Kotlin 在
  // content:// 上走的同一条路。任一条命中 `META-INF/container.xml` / `word/document.xml`
  // 才算 epub/docx，否则返回 null（普通漫画 ZIP、普通文本都走这里返回 null）。
  const entries = zipEntryNames(input.bytes);
  if (entries !== null) {
    if (entries.includes('META-INF/container.xml')) return 'epub';
    if (entries.includes('word/document.xml')) return 'docx';
    return null;
  }
  const streamed = zipEntryNamesFromLocalHeaders(input.bytes);
  if (streamed.includes('META-INF/container.xml')) return 'epub';
  if (streamed.includes('word/document.xml')) return 'docx';
  return null;
}

/**
 * 尽力读出 ZIP 中央目录里的条目名（读不出返回 `null`，与 `runCatching().getOrNull()` 一致）。
 *
 * 与 Kotlin 的 `ZipFile(uri)` 对齐：只读末尾的中央目录，**不解压任何条目**。
 * 调用方（`importLocalBook` 的 `.zip` 路由）在决定「这是 EPUB / DOCX 还是漫画」
 * 时会先走到这里；用 `unzipSync` 会把整本漫画（上限 200 MB）全部膨胀一遍，而这
 * 一步只需要几个文件名。
 */
function zipEntryNames(bytes: Uint8Array): string[] | null {
  const central = readZipCentralDirectory(bytes);
  return central === null ? null : central.map((entry) => entry.name);
}

const ZIP_LOCAL_HEADER_SIG = 0x04034b50;

/**
 * 本地文件头顺序扫描 —— Kotlin `ZipInputStream` 分支（L85-99）的等价实现。
 *
 * 读法完全对应 `repeat(64)` + `budget.copyEntry`：最多 `MARKUP_ZIP_BUDGET.entries` 个条目，
 * 单条目不超过 `entryLimit`、累计不超过 `totalLimit`，超限即按 Kotlin 的 `require` 抛错
 * 被 `runCatching` 吞掉（那就是"认不出"）。名字读不出（截断/长度越界）同样收手。
 *
 * 之所以不能只看中央目录：`ZipFile` 在尾部损坏时会抛，Kotlin 于是回落到 `ZipInputStream`，
 * 而 `ZipInputStream` 只依赖每个条目的本地头，照样能把 `META-INF/container.xml` 认出来。
 * 只实现中央目录会让这类文件在 iOS 上被判成"认不出"，进而落到漫画/纯文本分支。
 */
function zipEntryNamesFromLocalHeaders(bytes: Uint8Array): string[] {
  const names: string[] = [];
  const decoder = new TextDecoder('latin1');
  let total = 0;
  let cursor = 0;
  while (names.length < MARKUP_ZIP_BUDGET.entries) {
    if (cursor + 30 > bytes.length || readU32Le(bytes, cursor) !== ZIP_LOCAL_HEADER_SIG) break;
    const compressedSize = readU32Le(bytes, cursor + 18);
    const uncompressedSize = readU32Le(bytes, cursor + 22);
    const nameLength = readU16Le(bytes, cursor + 26);
    const extraLength = readU16Le(bytes, cursor + 28);
    const nameStart = cursor + 30;
    if (nameLength === 0 || nameStart + nameLength > bytes.length) break;
    // ⚠ 顺序：Kotlin 先 `when (zip.nextEntry.name)` 判名、**再** `budget.copyEntry(zip)`
    // （L89-95）。所以命中容器的那个条目本身的体积不受预算约束 —— 先记账再判名会让
    // 一个「首个条目就是 10 MiB container.xml」的压缩包在 iOS 上认不出、在 Android 上认得出。
    const name = decoder.decode(bytes.subarray(nameStart, nameStart + nameLength));
    if (name === 'META-INF/container.xml' || name === 'word/document.xml') {
      names.push(name);
      return names;
    }
    // 与 `ArchiveBudget(8MiB, 24MiB, 64).copyEntry` 同一口径：按声明的解压后体积记账，
    // 超限即视为认不出（Kotlin 的 `require` 抛出后被 `runCatching` 吞掉）。
    total += uncompressedSize;
    if (uncompressedSize > MARKUP_ZIP_BUDGET.entryLimit || total > MARKUP_ZIP_BUDGET.totalLimit) break;
    names.push(name);
    const next = nameStart + nameLength + extraLength + compressedSize;
    // `compressedSize == 0` 且带 data descriptor（flag bit 3）时无法跳过数据，
    // 只能退化成"找下一个本地头签名"；Kotlin 的 ZipInputStream 会顺着 descriptor 走，
    // 但这里只需要条目名，签名扫描同样安全（长度不足 30 的假签名不会被当成条目）。
    cursor = compressedSize > 0 ? next : findNextLocalHeader(bytes, nameStart + nameLength + extraLength);
    if (cursor < 0) break;
  }
  return names;
}

function findNextLocalHeader(bytes: Uint8Array, from: number): number {
  for (let i = from; i + 30 <= bytes.length; i += 1) {
    if (readU32Le(bytes, i) === ZIP_LOCAL_HEADER_SIG) return i;
  }
  return -1;
}

function readU16Le(bytes: Uint8Array, offset: number): number {
  if (offset + 2 > bytes.length) return 0;
  return (bytes[offset] as number) | ((bytes[offset + 1] as number) << 8);
}

function readU32Le(bytes: Uint8Array, offset: number): number {
  if (offset + 4 > bytes.length) return 0;
  return (
    (((bytes[offset] as number) |
      ((bytes[offset + 1] as number) << 8) |
      ((bytes[offset + 2] as number) << 16) |
      ((bytes[offset + 3] as number) << 24)) >>>
    0)
  );
}

/* Kotlin 原名对位（`MarkupBookImporter.kt` L14-16）。 */

/**
 * `MarkupBookImporter.kt` L14 `markdownExtensions = listOf(TablesExtension, StrikethroughExtension)`。
 * Web 侧 `marked`/`markdown-it` 的等价开关。
 */
export const markdownExtensions = ['tables', 'strikethrough'] as const;

/**
 * `MarkupBookImporter.kt` L15 `markdownParser = Parser.builder().extensions(...).build()`。
 * Web 侧给出解析器配置（不是新解析器实例）。
 */
export const markdownParser = { extensions: markdownExtensions, html: true } as const;

/**
 * `MarkupBookImporter.kt` L16 `markdownRenderer = HtmlRenderer.builder().extensions(...).build()`。
 */
export const markdownRenderer = { extensions: markdownExtensions, escapeHtml: false } as const;
