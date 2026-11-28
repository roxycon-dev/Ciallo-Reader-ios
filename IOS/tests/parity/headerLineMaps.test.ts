/**
 * headerLineMaps.test.ts —— 源码文件头注里**手写 Kotlin 行号映射**的看门狗。
 *
 * 背景（真实事故，不是假设）：
 *   - `src/ui/components/god/GodMomentSheet.tsx` 头注曾声称 Kotlin 侧 1334 行、整套锚点
 *     偏早 4–12 行，真值是 1390 行（已手工重排）；
 *   - `docs/PARITY_EXCEPTIONS.md` 曾有约 15 行 Kotlin 锚点是错的（已手工重排）。
 * 这两次都属于同一类缺陷：**头注是人手维护的第二份行号表**，Kotlin 一动它就静默漂移。
 *
 * 本文件只做**机器可判**的那部分，不假装能判语义：
 *   ① 每个 `File.kt:Lstart[-Lend]` 都必须解析到一个真实存在的 Kotlin 文件（`tests/helpers/androidReference()`）；
 *   ② 引用的行区间必须**存在**：`1 <= start <= end <= 文件行数`；
 *   ③ 该区间去掉空白后必须**非空**；
 *   ④ 头注**成对写出的符号名**（反引号里那个名字）必须出现在被引用的区间里。
 * 「锚点指向的函数是否真的在讲那件事」不在断言范围内 —— 那需要语义理解，这里不碰。
 *
 * 权威来源一律走 `androidReference()`：优先 `tests/reference/android` 快照
 * （`novel-reader@a9c3baa4`），回落 `../novel-reader` 只读 checkout。**不写死绝对路径**，
 * 也不读宿主机上别的副本。
 *
 * 为什么要有 `KNOWN_STALE` 白名单：本文件落地时，8 个文件 146 条锚点里已有 31 条
 * 引用的区间内**找不到**配对的符号名（`docs` 里那两次事故的同款漂移，还没人重排）。
 * 门禁的价值在于「不再变多」，不在于「今天就全绿」：
 *   - 新增的越界 / 空区间 / 符号失配 → **红**（③④⑤）；
 *   - 白名单里已经修好的条目 → **也红**（⑥），逼账本缩小，不允许它僵死在原地；
 *   - 越界（②）**没有白名单通道**，且 ⑥ 里显式断言白名单里不许出现 `out-of-range`。
 *
 * ⑦⑧ 是合成负例：把假头注 + 假 Kotlin 文本喂进**同一个** `evaluateHeader()`，
 * 断言它真的会红。没有这两条，上面的断言完全可能是一组恒绿的摆设。
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import { androidReference } from '../helpers/androidReference';

/** 本仓库（IOS）根：`tests/parity/` 往上两级。 */
const REPO_ROOT = path.resolve(import.meta.dirname, '../..');

/** reference 根：`tests/reference/android`（快照缺失时会落到只读 checkout 的同一相对层）。 */
const REFERENCE_ROOT = path.dirname(androidReference('manifest.json'));

/** 头注里成套出现的 `File.kt:Lstart[-Lend]` 锚点。 */
const INLINE_ANCHOR =
  /([A-Za-z0-9_]+\.kt)\s*(?::\s*L?|L)(\d+(?:\s*[-–~]\s*L?\d+)?(?:\s*\/\s*L?\d+(?:\s*[-–~]\s*L?\d+)?)*)/g;

/** 行号映射表的一行：` *   - 134-140 \`rememberGodPrismColors\`（…）`。 */
const MAP_ROW = /^\s*\*\s*-\s*(\d+)(?:\s*[-–~]\s*(\d+))?\s+(\S.*)$/;

type MapMode = 'inline' | 'section';
type DefectKind = 'unresolved' | 'out-of-range' | 'blank' | 'symbol-missing';

interface CuratedFile {
  /** 相对仓库根（IOS 侧）的源码文件。 */
  readonly source: string;
  readonly mode: MapMode;
  /** `section` 模式：映射表所描述的那个 Kotlin 文件（reference 相对路径）。 */
  readonly kotlin?: string;
  /** `section` 模式：映射表起始行的字面标记。 */
  readonly marker?: string;
}

/** 锚点：`kotlin === null` 表示它属于 `section` 模式里那个被描述的文件。 */
interface RawAnchor {
  readonly kotlin: string | null;
  readonly start: number;
  readonly end: number;
  /** 头注为这条锚点写出的符号名；没有成对符号时为 null。 */
  readonly symbol: string | null;
}

interface Defect {
  readonly kind: DefectKind;
  readonly source: string;
  readonly kotlin: string;
  readonly start: number;
  readonly end: number;
  readonly symbol: string | null;
  /** 符号失配时，文件里离 `start` 最近的一次真实出现（没有则为 null），方便重排。 */
  readonly nearest: number | null;
}

interface FileOutcome {
  readonly source: string;
  readonly mode: MapMode;
  /** 解析到真实 Kotlin 文件的锚点数。 */
  readonly anchors: number;
  /** 通过 ②③ 的锚点数（区间存在且非空）。 */
  readonly checkable: number;
  /** 带配对符号的锚点数。 */
  readonly symbols: number;
  /** 配对符号确实落在区间内的锚点数。 */
  readonly verified: number;
  readonly defects: readonly Defect[];
}

/**
 * 曲线：这 8 个文件是本仓库头注行号映射最密集的（`src/**` 实测 165 个文件带映射，
 * 锚点数排行前 8：49 / 22 / 17 / 14 / 14 / 12 / 10 / 8）。加文件就加行 ——
 * 但**别**为了让它变绿而删行，`KNOWN_STALE` 是靠 ⑥ 逼着缩小的。
 */
const CURATED: readonly CuratedFile[] = [
  { source: 'src/ui/components/god/GodMomentSheet.tsx', mode: 'section', kotlin: 'app/src/main/java/com/example/god/GodMomentSheet.kt', marker: '行号映射' },
  { source: 'src/core/library/libraryComicDownload.ts', mode: 'inline' },
  { source: 'src/core/library/libraryBookShare.ts', mode: 'inline' },
  { source: 'src/core/wenku/themeCssVars.ts', mode: 'inline' },
  { source: 'src/ui/shared/pullOutHosts.ts', mode: 'inline' },
  { source: 'src/core/ui/designTokens.ts', mode: 'inline' },
  { source: 'src/platform/ios-native/devicePort.ts', mode: 'inline' },
  { source: 'src/core/library/libraryViewModel.ts', mode: 'inline' },
];

/**
 * 已知陈旧账本：`源码文件|Kotlin:start-end|kind|符号名` → 备注（实测真实位置）。
 * 每条都对应一次**还没人重排**的漂移，不是「允许它错」，而是「先把它钉住，别更多」。
 * `out-of-range` 不在此列（见 ③ 与 ⑥）。
 */
const KNOWN_STALE: ReadonlyMap<string, string> = new Map([
  // ── src/core/library/libraryComicDownload.ts（ComicDownloadManager.kt 只有 228 行）
  ['src/core/library/libraryComicDownload.ts|ComicDownloadManager.kt:45-49|symbol-missing|AtomicFile', '实测 :50'],
  ['src/core/library/libraryComicDownload.ts|ComicDownloadManager.kt:55-55|symbol-missing|takeIf', '实测 :64/:65/:67'],
  ['src/core/library/libraryComicDownload.ts|ComicDownloadManager.kt:56-56|symbol-missing|takeIf', '实测 :64/:65/:67'],
  ['src/core/library/libraryComicDownload.ts|ComicDownloadManager.kt:58-58|symbol-missing|takeIf', '实测 :64/:65/:67'],
  ['src/core/library/libraryComicDownload.ts|ComicDownloadManager.kt:115-115|symbol-missing|enqueueUniqueWork', '实测 :153'],
  ['src/core/library/libraryComicDownload.ts|ComicDownloadManager.kt:139-139|symbol-missing|deleteRecursively', '实测 :189'],
  ['src/core/library/libraryComicDownload.ts|ComicDownloadManager.kt:144-151|symbol-missing|source', '实测 :195'],
  ['src/core/library/libraryComicDownload.ts|ComicDownloadWorker.kt:26-26|symbol-missing|withContext', '实测 :28'],
  // ── src/core/library/libraryBookShare.ts（BookShareHelper.kt 369 行）
  ['src/core/library/libraryBookShare.ts|BookShareHelper.kt:141-141|symbol-missing|dirExists', 'Kotlin 里没有这个名字（是注入侧名字）'],
  ['src/core/library/libraryBookShare.ts|BookShareHelper.kt:141-143|symbol-missing|isComic', '实测 :175/:188'],
  ['src/core/library/libraryBookShare.ts|BookShareHelper.kt:181-181|symbol-missing|isEmpty', '实测 :213/:322'],
  ['src/core/library/libraryBookShare.ts|BookShareHelper.kt:211-211|symbol-missing|substringAfterLast', '实测 :295/:301/:313/:349'],
  ['src/core/library/libraryBookShare.ts|BookShareHelper.kt:243-243|symbol-missing|substringAfterLast', '实测 :295/:301/:313/:349'],
  ['src/core/library/libraryBookShare.ts|BookShareHelper.kt:249-249|symbol-missing|substringAfterLast', '实测 :295/:301/:313/:349'],
  ['src/core/library/libraryBookShare.ts|BookShareHelper.kt:250-250|symbol-missing|all', '实测 :296/:302'],
  ['src/core/library/libraryBookShare.ts|BookShareHelper.kt:261-261|symbol-missing|substringAfterLast', '实测 :295/:301/:313/:349'],
  ['src/core/library/libraryBookShare.ts|BookShareHelper.kt:289-294|symbol-missing|isComic', '实测 :175/:188'],
  ['src/core/library/libraryBookShare.ts|BookShareHelper.kt:298-298|symbol-missing|substringAfterLast', '实测 :295/:301/:313/:349'],
  ['src/core/library/libraryBookShare.ts|Book.kt:43-44|symbol-missing|comics_', 'Book.kt 122 行；isComic 在 :41-42'],
  // ── src/core/ui/designTokens.ts（ShelfSelectionHost.kt 共 1460 行）
  ['src/core/ui/designTokens.ts|ShelfSelectionHost.kt:148-148|symbol-missing|SHELF_ACTION_EXIT_MS', '实测 :149（:148 是 EDGE_ARM_NS）'],
  // ── src/platform/ios-native/devicePort.ts（Motion.kt 共 256 行）
  ['src/platform/ios-native/devicePort.ts|Motion.kt:140-140|symbol-missing|VibrationEffect', '实测 :158'],
  ['src/platform/ios-native/devicePort.ts|Motion.kt:157-157|symbol-missing|VibrationEffect', '实测 :158'],
  // ── src/ui/shared/pullOutHosts.ts（ReaderScreen.kt 共 5050 行）
  ['src/ui/shared/pullOutHosts.ts|ReaderScreen.kt:3197-3197|blank|', ':3197 是空行；paperOpen 实测 :3362/:3367/:3380/:3397'],
  // ── src/core/library/libraryViewModel.ts（LibraryViewModel.kt 1409 行 / MainActivity.kt）
  ['src/core/library/libraryViewModel.ts|LibraryViewModel.kt:51-51|symbol-missing|READER_UNSUPPORTED_FORMATS', '实测 :53/:57/:1263/:1368'],
  ['src/core/library/libraryViewModel.ts|LibraryViewModel.kt:62-62|symbol-missing|isComic', '实测 :89/:557/:1334'],
  ['src/core/library/libraryViewModel.ts|LibraryViewModel.kt:100-113|symbol-missing|cached', '实测 :143'],
  ['src/core/library/libraryViewModel.ts|LibraryViewModel.kt:207-207|symbol-missing|comicMessage', '实测 :230'],
  ['src/core/library/libraryViewModel.ts|LibraryViewModel.kt:1093-1093|symbol-missing|filter', '实测 :1193'],
  ['src/core/library/libraryViewModel.ts|LibraryViewModel.kt:1172-1172|symbol-missing|replaceNovel', '实测 :1250/:1255/:1277'],
  ['src/core/library/libraryViewModel.ts|MainActivity.kt:1428-1432|symbol-missing|LaunchedEffect', '实测 :1409'],
  ['src/core/library/libraryViewModel.ts|Book.kt:43-44|symbol-missing|isComicShelfRow', 'Book.kt 里没有这个名字；isComic 在 :41-42'],
]);

// ───────────────────────────── Kotlin 侧世界（真实磁盘） ─────────────────────────────

const kotlinTextCache = new Map<string, string>();

/** reference 相对路径 → 文本。 */
function readKotlin(relativeToReference: string): string {
  const cached = kotlinTextCache.get(relativeToReference);
  if (cached !== undefined) return cached;
  const text = readFileSync(androidReference(relativeToReference), 'utf8');
  kotlinTextCache.set(relativeToReference, text);
  return text;
}

/** 行数：末尾换行不算一行（与编辑器显示一致）。 */
function kotlinLineCount(text: string): number {
  const lines = text.split('\n');
  return text.endsWith('\n') ? lines.length - 1 : lines.length;
}

let kotlinIndexCache: ReadonlyMap<string, string> | null = null;

/** `File.kt` 基名 → reference 相对路径。重名取第一条（本快照实测 502 个文件无重名）。 */
function kotlinIndex(): ReadonlyMap<string, string> {
  if (kotlinIndexCache !== null) return kotlinIndexCache;
  const index = new Map<string, string>();
  const stack = [path.join(REFERENCE_ROOT, 'app')];
  while (stack.length > 0) {
    const dir = stack.pop();
    if (dir === undefined) break;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.name.endsWith('.kt') && !index.has(entry.name)) {
        index.set(entry.name, path.relative(REFERENCE_ROOT, full).replace(/\\/g, '/'));
      }
    }
  }
  kotlinIndexCache = index;
  return index;
}

interface MapWorld {
  readonly resolve: (kotlinFile: string) => string | null;
  readonly read: (relativeToReference: string) => string;
}

const DISK_WORLD: MapWorld = {
  resolve: (kotlinFile) => kotlinIndex().get(kotlinFile) ?? null,
  read: readKotlin,
};

// ───────────────────────────── 头注解析 ─────────────────────────────

/** 文件开头的块注释（jsdoc 或普通块注释），不含结束行。 */
function headerComment(source: string): string {
  const lines = source.split('\n');
  let cursor = 0;
  while (cursor < lines.length && (lines[cursor] ?? '').trim() === '') cursor += 1;
  const first = lines[cursor];
  if (first === undefined || !first.trim().startsWith('/*')) return '';
  const header: string[] = [];
  while (cursor < lines.length) {
    const line = lines[cursor];
    if (line === undefined || line.includes('*/')) break;
    header.push(line);
    cursor += 1;
  }
  return header.join('\n');
}

const IDENTIFIER = '[A-Za-z_$][A-Za-z0-9_$]*';
const DOTTED = new RegExp(`^(?:${IDENTIFIER}\\.)+(${IDENTIFIER})$`);
const FUN_DECL = new RegExp(`^fun\\s+(?:<[^>]*>\\s*)?(?:${IDENTIFIER}\\.)*(${IDENTIFIER})\\s*\\(`);
const TYPE_DECL = new RegExp(`^(?:data\\s+)?(?:object|class|enum\\s+class|interface)\\s+(${IDENTIFIER})`);
const VALUE_DECL = new RegExp(`^(?:private\\s+|internal\\s+|public\\s+)?(?:const\\s+)?(?:val|var)\\s+(${IDENTIFIER})`);
const ASSIGNED = new RegExp(`^(${IDENTIFIER})\\s*=`);
const CALLED = new RegExp(`^(?:${IDENTIFIER}\\.)*(${IDENTIFIER})\\s*\\(`);
const LAMBDA_CALLED = new RegExp(`^(?:${IDENTIFIER}\\.)*(${IDENTIFIER})\\s*\\{`);

/** 反引号里不是符号名的东西（散文词、类型名）。 */
const NOT_A_SYMBOL = new Set([
  'the', 'and', 'not', 'for', 'with', 'this', 'that', 'from', 'into', 'when', 'then', 'else',
  'null', 'true', 'false', 'new', 'fun', 'val', 'var', 'if', 'is', 'byte', 'size', 'min', 'max',
  'Int', 'Long', 'Float', 'Double', 'String', 'Boolean', 'Unit', 'Any', 'List', 'Map',
]);

function symbolInSpan(span: string): string | null {
  const text = span.trim();
  if (text === '') return null;
  const accept = (name: string | undefined): string | null =>
    name !== undefined && name.length >= 3 && !NOT_A_SYMBOL.has(name) ? name : null;
  if (new RegExp(`^${IDENTIFIER}$`).test(text)) return accept(text);
  const dotted = text.match(DOTTED);
  if (dotted !== null) return accept(dotted[1]);
  for (const pattern of [FUN_DECL, TYPE_DECL, VALUE_DECL, ASSIGNED, CALLED, LAMBDA_CALLED]) {
    const match = text.match(pattern);
    if (match !== null) return accept(match[1]);
  }
  return null;
}

/** 反引号区间：[start, end] 是两侧反引号的下标。 */
interface CodeSpan {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

function codeSpans(line: string): CodeSpan[] {
  const ticks: number[] = [];
  for (let i = 0; i < line.length; i += 1) if (line[i] === '`') ticks.push(i);
  const spans: CodeSpan[] = [];
  for (let i = 0; i + 1 < ticks.length; i += 2) {
    const start = ticks[i] ?? 0;
    const end = ticks[i + 1] ?? start;
    spans.push({ start, end, text: line.slice(start + 1, end) });
  }
  return spans;
}

/**
 * 锚点**成对**的符号名：优先取与锚点同一个反引号区间里、锚点之后的那段
 * （`` `WenkuTokens.kt:32` `PaperLight` `` 这种其实是两个区间，走第二条规则）；
 * 否则取同一行右侧最近第一个能当符号名的反引号内容。
 */
function pairedSymbol(line: string, anchorEnd: number): string | null {
  const spans = codeSpans(line);
  for (const span of spans) {
    if (span.start < anchorEnd && anchorEnd < span.end) {
      const symbol = symbolInSpan(span.text.slice(anchorEnd - span.start - 1));
      if (symbol !== null) return symbol;
    }
  }
  for (const span of spans) {
    if (span.start < anchorEnd) continue;
    const symbol = symbolInSpan(span.text);
    if (symbol !== null) return symbol;
  }
  return null;
}

/** `55/56/58`、`45-49`、`L140` → 若干闭区间。 */
function rangesOf(raw: string): { start: number; end: number }[] {
  const ranges: { start: number; end: number }[] = [];
  for (const part of raw.split('/')) {
    const match = part.match(/L?(\d+)(?:\s*[-–~]\s*L?(\d+))?/);
    if (match === null) continue;
    const start = Number(match[1]);
    ranges.push({ start, end: Number(match[2] ?? start) });
  }
  return ranges;
}

function inlineAnchors(header: string): RawAnchor[] {
  const anchors: RawAnchor[] = [];
  for (const line of header.split('\n')) {
    INLINE_ANCHOR.lastIndex = 0;
    let match = INLINE_ANCHOR.exec(line);
    while (match !== null) {
      const anchorEnd = match.index + match[0].length;
      const symbol = pairedSymbol(line, anchorEnd);
      for (const range of rangesOf(match[2] ?? '')) {
        anchors.push({ kotlin: match[1] ?? '', start: range.start, end: range.end, symbol });
      }
      match = INLINE_ANCHOR.exec(line);
    }
  }
  return anchors;
}

/** `section` 模式：从标记行往下，连续吃掉 ` * - 123-456 …` 形式的行。 */
function sectionAnchors(header: string, marker: string): RawAnchor[] {
  const lines = header.split('\n');
  const first = lines.findIndex((line) => line.includes(marker));
  if (first < 0) return [];
  const anchors: RawAnchor[] = [];
  for (let i = first; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    if (line.replace(/^\s*\*/, '').trim() === '') break;
    const match = line.match(MAP_ROW);
    if (match === null) continue;
    const start = Number(match[1]);
    anchors.push({
      kotlin: null,
      start,
      end: Number(match[2] ?? start),
      symbol: pairedSymbol(line, line.indexOf(match[3] ?? '')),
    });
  }
  return anchors;
}

function extractAnchors(header: string, spec: CuratedFile): RawAnchor[] {
  if (spec.mode === 'inline') return inlineAnchors(header);
  return sectionAnchors(header, spec.marker ?? '');
}

// ───────────────────────────── 判定 ─────────────────────────────

function nearestSymbolLine(text: string, symbol: string, around: number): number | null {
  const lines = text.split('\n');
  let best: number | null = null;
  for (let i = 0; i < lines.length; i += 1) {
    if (!(lines[i] ?? '').includes(symbol)) continue;
    const line = i + 1;
    if (best === null || Math.abs(line - around) < Math.abs(best - around)) best = line;
  }
  return best;
}

/**
 * 对一个源码文件头注跑完 ①②③④。纯函数：Kotlin 侧只经 `world` 取值，
 * 于是 ⑦⑧ 可以用假头注 + 假 Kotlin 文本证明这套断言真的会红。
 */
function evaluateHeader(header: string, spec: CuratedFile, world: MapWorld): FileOutcome {
  const defects: Defect[] = [];
  let anchors = 0;
  let checkable = 0;
  let symbols = 0;
  let verified = 0;

  for (const anchor of extractAnchors(header, spec)) {
    const kotlin = anchor.kotlin ?? path.basename(spec.kotlin ?? '');
    const push = (kind: DefectKind, nearest: number | null = null): void => {
      defects.push({ kind, source: spec.source, kotlin, start: anchor.start, end: anchor.end, symbol: anchor.symbol, nearest });
    };
    const relative = anchor.kotlin === null ? spec.kotlin ?? null : world.resolve(anchor.kotlin);
    if (relative === null) {
      push('unresolved');
      continue;
    }
    anchors += 1;
    const text = world.read(relative);
    const total = kotlinLineCount(text);
    if (anchor.start < 1 || anchor.end < anchor.start || anchor.end > total) {
      push('out-of-range');
      continue;
    }
    const slice = text.split('\n').slice(anchor.start - 1, anchor.end).join('\n');
    checkable += 1;
    if (slice.trim() === '') push('blank');
    if (anchor.symbol === null) continue;
    symbols += 1;
    if (slice.includes(anchor.symbol)) {
      verified += 1;
      continue;
    }
    push('symbol-missing', nearestSymbolLine(text, anchor.symbol, anchor.start));
  }

  return { source: spec.source, mode: spec.mode, anchors, checkable, symbols, verified, defects };
}

function defectKey(defect: Defect): string {
  return `${defect.source}|${defect.kotlin}:${defect.start}-${defect.end}|${defect.kind}|${defect.symbol ?? ''}`;
}

function describeDefect(defect: Defect): string {
  const symbol = defect.symbol === null ? '' : ` \`${defect.symbol}\``;
  const nearest = defect.nearest === null ? '' : `（最近一次真实出现 :${defect.nearest}）`;
  return `${defect.source} → ${defect.kotlin}:${defect.start}-${defect.end} ${defect.kind}${symbol}${nearest}`;
}

let reportCache: readonly FileOutcome[] | null = null;

/** 对 `CURATED` 全部跑一遍（结果缓存：6 组断言共用同一份快照读取）。 */
function report(): readonly FileOutcome[] {
  if (reportCache !== null) return reportCache;
  reportCache = CURATED.map((spec) => {
    const header = headerComment(readFileSync(path.resolve(REPO_ROOT, spec.source), 'utf8'));
    return evaluateHeader(header, spec, DISK_WORLD);
  });
  return reportCache;
}

function defectsOf(kind: DefectKind): readonly Defect[] {
  return report().flatMap((outcome) => outcome.defects).filter((defect) => defect.kind === kind);
}

// ───────────────────────────── 门禁 ─────────────────────────────

describe('① 抽取器活着：8 个文件都在，锚点不是 0', () => {
  it('每个文件都至少被抓到 5 条锚点（少于这个数说明正则或头注形状变了）', () => {
    for (const outcome of report()) {
      expect(outcome.anchors, `${outcome.source} 只解析出 ${outcome.anchors} 条锚点`).toBeGreaterThanOrEqual(5);
    }
  });

  it('总量 ≥ 140 条，且 checkable 与 anchors 同量（昨天实测 146 / 146）', () => {
    const total = report().reduce(
      (acc, outcome) => ({
        anchors: acc.anchors + outcome.anchors,
        checkable: acc.checkable + outcome.checkable,
        symbols: acc.symbols + outcome.symbols,
        verified: acc.verified + outcome.verified,
      }),
      { anchors: 0, checkable: 0, symbols: 0, verified: 0 },
    );
    expect(total.anchors).toBeGreaterThanOrEqual(140);
    expect(total.checkable).toBeGreaterThanOrEqual(140);
    expect(total.symbols).toBeGreaterThanOrEqual(90);
    // 配对符号的命中下限：允许 `KNOWN_STALE` 里那些，但不允许「一条都对不上」。
    expect(total.verified).toBeGreaterThanOrEqual(60);
  });

  it('`section` 模式的抓取与朴素的「行首序号」计数一致（防止漏掉表格行）', () => {
    const spec = CURATED[0];
    expect(spec).toBeDefined();
    if (spec === undefined) return;
    const header = headerComment(readFileSync(path.resolve(REPO_ROOT, spec.source), 'utf8'));
    const naive = header
      .split('\n')
      .filter((line) => /^\s*\*\s*-\s*\d+(?:\s*[-–~]\s*\d+)?\s+\S/.test(line)).length;
    expect(extractAnchors(header, spec).length).toBe(naive);
    expect(naive).toBeGreaterThanOrEqual(40);
  });
});

describe('② 每个锚点都要落到真实存在的 Kotlin 文件', () => {
  it('unresolved 必须为空（`File.kt` 在 reference 快照里找不到 = 头注写错了文件名）', () => {
    const unresolved = defectsOf('unresolved').map(describeDefect);
    expect(unresolved, `无法解析的 Kotlin 文件名：\n${unresolved.join('\n')}`).toEqual([]);
  });
});

describe('③ 行号必须在文件范围内 —— 这条没有白名单', () => {
  it('没有任何锚点引用超出文件末尾（GodMomentSheet.tsx 当初就是死在这里）', () => {
    const outOfRange = defectsOf('out-of-range').map(describeDefect);
    expect(outOfRange, `越界锚点：\n${outOfRange.join('\n')}`).toEqual([]);
  });

  it('区间必须非退化：1 <= start <= end <= 行数', () => {
    for (const outcome of report()) {
      for (const defect of outcome.defects) {
        if (defect.kind !== 'out-of-range') continue;
        expect(defect.start).toBeGreaterThanOrEqual(1);
        expect(defect.end).toBeGreaterThanOrEqual(defect.start);
      }
    }
  });
});

describe('④ 引用的区间去空白后必须非空', () => {
  it('blank 集合必须与 `KNOWN_STALE` 里登记的完全相等', () => {
    const found = defectsOf('blank').map(defectKey).sort();
    const expected = [...KNOWN_STALE.keys()].filter((key) => key.includes('|blank|')).sort();
    expect(found, `空区间 / 账本不一致：\n找到 ${found.join('\n')}\n账本 ${expected.join('\n')}`).toEqual(expected);
  });
});

describe('⑤ 成对符号必须出现在被引用的区间里', () => {
  it('symbol-missing 集合必须与 `KNOWN_STALE` 里登记的完全相等', () => {
    const found = defectsOf('symbol-missing').map(defectKey).sort();
    const expected = [...KNOWN_STALE.keys()].filter((key) => key.includes('|symbol-missing|')).sort();
    expect(found, `符号失配：\n找到 ${found.join('\n')}\n账本 ${expected.join('\n')}`).toEqual(expected);
  });

  it('`KNOWN_STALE` 里不许出现越界条目（越界是硬红，不给白名单通道）', () => {
    const smuggled = [...KNOWN_STALE.keys()].filter((key) => key.includes('|out-of-range|'));
    expect(smuggled).toEqual([]);
  });
});

describe('⑥ 账本只能缩小：修好了的条目必须从 `KNOWN_STALE` 删掉', () => {
  it('没有任何账本条目「已经不再复现」', () => {
    const live = new Set(
      report().flatMap((outcome) => outcome.defects).map(defectKey),
    );
    const stale = [...KNOWN_STALE.keys()].filter((key) => !live.has(key));
    expect(
      stale,
      `这些条目已经不是缺陷了，请从 KNOWN_STALE 删除：\n${stale.join('\n')}`,
    ).toEqual([]);
  });
});

describe('⑦ 合成负例：引用行号越过文件末尾必须红', () => {
  const FAKE_KOTLIN = ['package demo', '', 'fun alpha() {', '    return', '}', '', 'fun beta() = 1', ''].join('\n');
  const FAKE_WORLD: MapWorld = {
    resolve: (kotlinFile) => (kotlinFile === 'Fake.kt' ? 'Fake.kt' : null),
    read: () => FAKE_KOTLIN,
  };
  const FAKE_FILE: CuratedFile = { source: 'src/fake/Fake.ts', mode: 'inline' };
  const only = (header: string): readonly Defect[] => evaluateHeader(header, FAKE_FILE, FAKE_WORLD).defects;

  it('正例：`Fake.kt:3-5` 落在 7 行里且非空 → 无缺陷', () => {
    expect(only('/**\n * `Fake.kt:3-5` `alpha`\n */\n')).toEqual([]);
  });

  it('反例：`Fake.kt:99` 越界 → out-of-range', () => {
    const defects = only('/**\n * `Fake.kt:99` `alpha`\n */\n');
    expect(defects.map((defect) => defect.kind)).toEqual(['out-of-range']);
    expect(defects[0]?.start).toBe(99);
  });

  it('反例：`Fake.kt:3-999` 起点合法、终点越界 → 仍然 out-of-range', () => {
    expect(only('/**\n * `Fake.kt:3-999`\n */\n').map((defect) => defect.kind)).toEqual(['out-of-range']);
  });

  it('反例：`Fake.kt:0` 不是行号 → out-of-range', () => {
    expect(only('/**\n * `Fake.kt:0`\n */\n').map((defect) => defect.kind)).toEqual(['out-of-range']);
  });

  it('反例：`Fake.kt` 整个文件不存在 → unresolved', () => {
    expect(only('/**\n * `Nope.kt:3`\n */\n').map((defect) => defect.kind)).toEqual(['unresolved']);
  });

  it('反例：区间落在空行上 → blank', () => {
    const defects = only('/**\n * `Fake.kt:2`\n */\n');
    expect(defects.map((defect) => defect.kind)).toEqual(['blank']);
  });
});

describe('⑧ 合成负例：符号不在被引用的区间里必须红', () => {
  const FAKE_KOTLIN = ['package demo', '', 'fun alpha() {', '    return', '}', '', 'fun beta() = 1', ''].join('\n');
  const FAKE_WORLD: MapWorld = {
    resolve: (kotlinFile) => (kotlinFile === 'Fake.kt' ? 'Fake.kt' : null),
    read: () => FAKE_KOTLIN,
  };
  const evaluate = (header: string): FileOutcome =>
    evaluateHeader(header, { source: 'src/fake/Fake.ts', mode: 'inline' }, FAKE_WORLD);

  it('反例：`Fake.kt:1-2` 配 `beta`（真实在 :7）→ symbol-missing 且 nearest 指出真实行', () => {
    const outcome = evaluate('/**\n * `Fake.kt:1-2` `beta()`\n */\n');
    expect(outcome.symbols).toBe(1);
    expect(outcome.verified).toBe(0);
    expect(outcome.defects.map((defect) => defect.kind)).toEqual(['symbol-missing']);
    expect(outcome.defects[0]?.symbol).toBe('beta');
    expect(outcome.defects[0]?.nearest).toBe(7);
  });

  it('正例：同一个 `beta` 换成 `Fake.kt:7` → 无缺陷且 verified=1', () => {
    const outcome = evaluate('/**\n * `Fake.kt:7` `beta()`\n */\n');
    expect(outcome.defects).toEqual([]);
    expect(outcome.verified).toBe(1);
  });

  it('没有配对符号的锚点不计入 symbols（散文里的反引号不该被当符号）', () => {
    const outcome = evaluate('/**\n * `Fake.kt:3-5` 与 `the`、`fun` 这类散文词\n */\n');
    expect(outcome.symbols).toBe(0);
    expect(outcome.defects).toEqual([]);
  });
});

describe('⑨ 逐文件报表（锚点数 / 可校验数 / 符号命中数）', () => {
  it('打印报表，并断言每个文件至少有一条锚点通过 ②③', () => {
    const rows = report().map(
      (outcome) =>
        `${outcome.source.padEnd(46)} [${outcome.mode.padEnd(7)}] 锚点 ${String(outcome.anchors).padStart(3)}` +
        ` | 可校验 ${String(outcome.checkable).padStart(3)}` +
        ` | 配对符号 ${String(outcome.verified).padStart(2)}/${String(outcome.symbols).padStart(2)}` +
        ` | 缺陷 ${String(outcome.defects.length).padStart(2)}`,
    );
    console.log(`\n[headerLineMaps] ${CURATED.length} 个文件：\n${rows.join('\n')}\n`);
    const stale = [...KNOWN_STALE.entries()].map(([key, note]) => `${key}  ← ${note}`);
    console.log(`[headerLineMaps] KNOWN_STALE ${KNOWN_STALE.size} 条（待重排）：\n${stale.join('\n')}\n`);
    for (const outcome of report()) {
      expect(outcome.checkable, `${outcome.source} 没有一条锚点可校验`).toBeGreaterThan(0);
    }
  });
});
