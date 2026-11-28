/**
 * readerSelectionHostParity.test.ts —— 选段面板（`ReaderSelectionSheet`）与其宿主
 * `ui/ReaderScreen.kt` L1936-1948 的留白处等价性。
 *
 * 本文件只回答四个问题，每条期望值都先用 `androidReference()` 打开 **Kotlin 原文**
 * 取字面量/切片，再与 TS 实现比对（不抄本仓注释、不写死「记忆里的」Kotlin）：
 *
 *   ① **最短选段长度**：面板打开前有没有门槛？
 *      `ReaderScreen.kt` 的宿主只写 `textSelection?.let { selected -> … }`，
 *      `openSelection`（L1331-1335）也只写三件事（关自动滚动 / 收进度球 / 写状态），
 *      没有任何 `.length` 比较。唯一的「长度守卫」在竖排 WebView 的 ActionMode 回调
 *      （`VerticalNovelBody.kt:277` `end in (start + 1)..text.length`）—— 那是
 *      「ActionMode 菜单要不要弹」的判据，不是面板门槛。
 *   ② **四个动作及其可用规则**：`enabled = excerpt.isNotBlank()` × 4（查词 / 复制 /
 *      添加批注 / 保存），图片两个再叠 `&& !working`。`save` **不**搭 `working`。
 *   ③ **选中摘录怎么量**：`val excerpt = value.text.substring(start, end)`，`start` /
 *      `end` 来自 `TextFieldValue.selection.min/.max`，既不 trim 也不截断；
 *      `take(1600)` 只在渲染卡片那一步（`renderExcerptCard` L255）。
 *   ④ **空 / 太短状态的文案**：Kotlin 面板只有一条错误文案（`无法生成摘录图片`），
 *      没有任何「选得太短」「请再多选几个字」之类的话。本文件把 Kotlin 面板里
 *      `tr("…")` 的**字面量全集**抽出来，要求 TS 面板的字面量集合与之相同
 *      （唯一允许的多余项是 Web 无障碍用的进度圈 `aria-label`）。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { androidReference } from '../helpers/androidReference';
import {
  EXCERPT_FAILURE_MESSAGE,
  EXCERPT_FILE_NAME,
  EXCERPT_PASSAGE_LIMIT,
  SELECTION_NOTE_LIMIT,
  initialSelectionRange,
  isBlankLikeKotlin,
  limitSelectionNote,
  markPayload,
  selectionActionsEnabled,
  selectionExcerptEnabled,
  selectionRangeOf,
  selectionSheetTitle,
  trackFieldSelection,
} from '@ui/reader/readerSelection';
import { selectionFromVertical } from '@ui/reader/verticalNovelBody';

const ROOT = path.resolve(import.meta.dirname, '../..');

function kotlin(relative: string): string {
  return readFileSync(androidReference(relative), 'utf8').replace(/\r/g, '');
}

/** 1-based、闭区间的行切片（与 Kotlin 行号对齐，便于把锚点写成原文行号）。 */
function lines(source: string, from: number, to: number): string {
  return source.split('\n').slice(from - 1, to).join('\n');
}

const SELECTION_KT = kotlin('app/src/main/java/com/example/ui/reader/ReaderSelection.kt');
const READER_KT = kotlin('app/src/main/java/com/example/ui/ReaderScreen.kt');
const VERTICAL_KT = kotlin('app/src/main/java/com/example/ui/reader/VerticalNovelBody.kt');
const STRINGS_KT = kotlin('app/src/main/java/com/example/i18n/Strings.kt');
const READER_PAGE_TS = readFileSync(
  path.join(ROOT, 'src/ui/pages/ReaderPage.tsx'),
  'utf8',
).replace(/\r/g, '');
const SHEET_TS = readFileSync(
  path.join(ROOT, 'src/ui/components/reader/ReaderSelectionSheet.tsx'),
  'utf8',
).replace(/\r/g, '');
const SELECTION_TS = readFileSync(path.join(ROOT, 'src/ui/reader/readerSelection.ts'), 'utf8').replace(
  /\r/g,
  '',
);
const STRINGS_TS = readFileSync(path.join(ROOT, 'src/core/i18n/strings.ts'), 'utf8').replace(/\r/g, '');

/** 面板本体（L96-235）—— 只看这个区块，别把 `wordSelection` 的字面量混进来。 */
const SHEET_KT_BODY = lines(SELECTION_KT, 96, 235);
/** 宿主 L1936-1948（含 `let` 尾巴，避免切到下一个分支）。 */
const HOST_KT = lines(READER_KT, 1936, 1953);
/** `openSelection`（L1331-1335）。 */
const OPEN_SELECTION_KT = lines(READER_KT, 1331, 1335);

function count(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1;
}

/** 抽 `tr("…")` / `tr('…')` 的字面量集合。 */
function trLiterals(source: string): string[] {
  const found = new Set<string>();
  for (const match of source.matchAll(/\btr\(\s*(['"])(.+?)\1\s*\)/g)) {
    if (match[2] !== undefined) found.add(match[2]);
  }
  return [...found];
}

describe('① 最短选段长度：面板打开前没有任何门槛（ReaderScreen.kt:1938 / 1331-1335）', () => {
  it('宿主只有 textSelection?.let，没有长度/空白判断', () => {
    expect(HOST_KT).toContain('textSelection?.let { selected ->');
    expect(HOST_KT).toContain('ReaderSelectionSheet(selected, bookTitle, currentChapter?.title.orEmpty(),');
    // 四种「门槛」写法在宿主里一个都不能有。
    for (const forbidden of [
      'selection.length',
      'excerpt.length',
      'isBlank',
      'isNotEmpty',
      '至少',
      '太短',
      '过短',
      '请选择更多',
    ]) {
      expect(HOST_KT, `宿主不应对选段设门槛（含 "${forbidden}"）`).not.toContain(forbidden);
    }
    // 唯一的长度相关表达式是落库时的坐标夹取，与「能不能开面板」无关。
    expect(HOST_KT).toContain('val rawStart = coordinates.raw(start).coerceIn(0, raw.length)');
    expect(HOST_KT).toContain('val rawEnd = coordinates.raw(end).coerceIn(rawStart, raw.length)');
    expect(HOST_KT).toContain('if (rawEnd > rawStart) {');
  });

  it('openSelection 只做三件事，没有最小长度', () => {
    expect(OPEN_SELECTION_KT).toContain('isAutoScrolling = false');
    expect(OPEN_SELECTION_KT).toContain('scrubberVisible = false');
    expect(OPEN_SELECTION_KT).toContain('textSelection = it');
    expect(OPEN_SELECTION_KT).not.toMatch(/\.length|isBlank|>=/);
  });

  it('iOS 侧两个宿主同样没有门槛（ReaderPage / sheet 组件都不判长度）', () => {
    const openSelection = /const openSelection = useCallback\([\s\S]{0,600}?\n {2}\}, \[/;
    const block = openSelection.exec(READER_PAGE_TS);
    expect(block, 'ReaderPage.tsx 应有 openSelection').not.toBeNull();
    expect(block?.[0]).not.toMatch(/\.length\s*[<>=]|isBlank/);
    expect(SHEET_TS).not.toMatch(/MIN_SELECTION|selectionMinLength/);
    // 面板自己没有「不满足就把面板关掉」的开关：只保留 Kotlin 的 four-gate。
    expect(SHEET_TS).not.toMatch(/excerpt\.trim\(\)/);
  });

  it('唯一存在的「1 字符」守卫是竖排 WebView 的 ActionMode 回调，且 TS 同值', () => {
    expect(VERTICAL_KT).toContain('if (start >= 0 && end in (start + 1)..text.length) {');
    const text = 'x'.repeat(100);
    expect(selectionFromVertical({ text, start: 10, end: 10 })).toBeNull();
    expect(selectionFromVertical({ text, start: 10, end: 11 })).not.toBeNull();
    expect(selectionFromVertical({ text, start: -1, end: 5 })).toBeNull();
    expect(selectionFromVertical({ text, start: 0, end: 101 })).toBeNull();
  });
});

describe('② 四个动作与可用规则（ReaderSelection.kt:194 / 201 / 202 / 219 / 224 / 227）', () => {
  it('Kotlin 原文：四个 isNotBlank、图片两个再叠 !working', () => {
    // `enabled = excerpt.isNotBlank()`（后面不接 `&&`）单独出现 4 次
    // （查词 / 复制 / 添加批注 / 保存）；图片那两条接着 `&& !working`。
    const bare = SHEET_KT_BODY.match(/enabled = excerpt\.isNotBlank\(\)(?! &&)/g) ?? [];
    expect(bare).toHaveLength(4);
    expect(count(SHEET_KT_BODY, 'enabled = excerpt.isNotBlank()')).toBe(6);
    expect(count(SHEET_KT_BODY, 'enabled = excerpt.isNotBlank() && !working')).toBe(2);
    expect(SHEET_KT_BODY).toContain('Text(tr("查词"))');
    expect(SHEET_KT_BODY).toContain('Text(tr("复制"))');
    expect(SHEET_KT_BODY).toContain('Text(tr("添加批注"))');
    expect(SHEET_KT_BODY).toContain('Text(tr("保存"))');
    expect(SHEET_KT_BODY).toContain('Text(tr("分享摘录图片"))');
    expect(SHEET_KT_BODY).toContain('Text(tr("保存摘录图片"))');
    // 「保存」那一条只有 isNotBlank，没有别的附加条件。
    expect(SHEET_KT_BODY).toContain(
      '}, enabled = excerpt.isNotBlank()) { Text(tr("保存")) }',
    );
  });

  it('TS 的六格真值表逐格对齐', () => {
    expect(selectionActionsEnabled('abc', false)).toEqual({
      dictionary: true,
      copy: true,
      editing: true,
      save: true,
      share: true,
      saveImage: true,
    });
    // working 只掐图片两个动作。
    expect(selectionActionsEnabled('abc', true)).toEqual({
      dictionary: true,
      copy: true,
      editing: true,
      save: true,
      share: false,
      saveImage: false,
    });
    expect(selectionActionsEnabled('', false)).toEqual({
      dictionary: false,
      copy: false,
      editing: false,
      save: false,
      share: false,
      saveImage: false,
    });
    expect(selectionActionsEnabled(' \n\t\u3000', false).copy).toBe(false);
    expect(selectionSheetTitle(true)).toBe('范围批注');
    expect(selectionSheetTitle(false)).toBe('正文选段');
  });

  it('isNotBlank 用 Kotlin Char.isWhitespace() 语义，而不是 JS trim()', () => {
    for (const blank of ['', ' ', '\n', '\t', '\u000B', '\u000C', '\r', '\u001C', '\u00A0', '\u1680', '\u2000', '\u2028', '\u2029', '\u202F', '\u205F', '\u3000']) {
      expect(isBlankLikeKotlin(blank), `Kotlin 认为 ${JSON.stringify(blank)} 是空白`).toBe(true);
    }
    // BOM / ZWNBSP：JS `' \uFEFF '.trim() === ''`，Kotlin `isBlank()` 却是 false。
    expect(isBlankLikeKotlin('\uFEFF')).toBe(false);
    expect(' \uFEFF '.trim()).toBe('');
    expect(selectionExcerptEnabled('\uFEFF')).toBe(true);
    expect(selectionActionsEnabled('\uFEFF', false).dictionary).toBe(true);
    expect(isBlankLikeKotlin('a')).toBe(false);
    expect(selectionExcerptEnabled('。')).toBe(true);
  });
});

describe('③ 选中摘录怎么量（ReaderSelection.kt:108-110 / 118-120 / 155-156 / 255）', () => {
  it('Kotlin 原文：TextFieldValue 的选区现算 substring，不 trim、不截断', () => {
    expect(SHEET_KT_BODY).toContain('var value by remember(selection) {');
    expect(SHEET_KT_BODY).toContain(
      'mutableStateOf(TextFieldValue(selection.passage, TextRange(selection.start, selection.end)))',
    );
    expect(SHEET_KT_BODY).toContain('val start = value.selection.min');
    expect(SHEET_KT_BODY).toContain('val end = value.selection.max');
    expect(SHEET_KT_BODY).toContain('val excerpt = value.text.substring(start, end)');
    // 面板把 excerpt 原样交给渲染函数；`take(1600)` 只在 renderExcerptCard 里。
    expect(SHEET_KT_BODY).toContain('renderExcerptCard(context, book, chapter, excerpt, accent)');
    expect(SHEET_KT_BODY).not.toContain('excerpt.trim()');
    expect(SHEET_KT_BODY).not.toContain('excerpt.take(');
    expect(SELECTION_KT).toContain('val passage = layout(excerpt.take(1600), 43f, ink, 24)');
    expect(EXCERPT_PASSAGE_LIMIT).toBe(1600);
    // 只读字段仍然是 7 行；笔记 5 行 + take(1200)。
    expect(SHEET_KT_BODY).toContain('readOnly = true, maxLines = 7,');
    expect(SHEET_KT_BODY).toContain('OutlinedTextField(note, { note = it.take(1200) }, Modifier.fillMaxWidth(), maxLines = 5,');
    expect(SELECTION_NOTE_LIMIT).toBe(1200);
  });

  it('selectionRangeOf 复刻 substring + 夹取（越界 / 反向 / 负数）', () => {
    expect(selectionRangeOf('abcdef', { start: 2, end: 4 })).toEqual({ start: 2, end: 4, excerpt: 'cd' });
    expect(selectionRangeOf('abcdef', { start: 5, end: 99 })).toEqual({ start: 5, end: 6, excerpt: 'f' });
    expect(selectionRangeOf('abcdef', { start: 4, end: 1 })).toEqual({ start: 4, end: 4, excerpt: '' });
    expect(selectionRangeOf('abcdef', { start: -3, end: 2 })).toEqual({ start: 0, end: 2, excerpt: 'ab' });
    // 摘录保持原样：前后空白与换行都属于「选中的文字」。
    expect(selectionRangeOf('a b\nc', { start: 0, end: 5 }).excerpt).toBe('a b\nc');
    // 打开路径与拖手柄路径必须同源（同一段夹取逻辑）。
    const selection = { passage: 'abcdef', start: 9, end: 2, sourceOffset: 7 };
    expect(initialSelectionRange(selection)).toEqual(selectionRangeOf('abcdef', selection));
  });

  it('拖手柄读数：失焦折叠是浏览器噪音，聚焦折叠才是 TextRange.Zero', () => {
    const previous = { start: 1, end: 4 };
    expect(trackFieldSelection(previous, { start: 0, end: 0 }, false)).toEqual({ start: 1, end: 4 });
    expect(trackFieldSelection(previous, { start: 0, end: 0 }, true)).toEqual({ start: 0, end: 0 });
    expect(trackFieldSelection(previous, { start: 2, end: 6 }, false)).toEqual({ start: 2, end: 6 });
    expect(trackFieldSelection(null, { start: 0, end: 0 }, false)).toEqual({ start: 0, end: 0 });
  });

  it('markPayload 的 excerpt 也是现算（range.excerpt 过期不采信）+ sourceOffset', () => {
    const selection = { passage: 'abcdef', start: 1, end: 3, sourceOffset: 100 };
    const stale = { start: 1, end: 3, excerpt: '过期的旧选段' };
    expect(markPayload(selection, stale, 'note', true)).toEqual({
      start: 101,
      end: 103,
      excerpt: 'bc',
      note: 'note',
      underline: true,
    });
    expect(SELECTION_KT).toContain(
      'exit { onMark(selection.sourceOffset + start, selection.sourceOffset + end, excerpt, note, underline) }',
    );
  });

  it('笔记上限按 UTF-16 码元截断（Kotlin String.take 的语义）', () => {
    const ascii = `${'a'.repeat(1199)}bb`;
    expect(limitSelectionNote(ascii)).toHaveLength(1200);
    expect(limitSelectionNote('短')).toBe('短');
    // 代理对不会被「补齐」：Kotlin take(1200) 同样会留下半个代理对。
    const emoji = `${'x'.repeat(1199)}😀`;
    const limited = limitSelectionNote(emoji);
    expect(limited).toHaveLength(1200);
    expect(limited.charCodeAt(1199)).toBe(0xd83d);
    expect(Array.from(limited)).toHaveLength(1200); // 半个代理对 → 码点数 == 码元数
  });
});

describe('④ 空 / 太短状态：只有一条错误文案，没有多余提示', () => {
  it('Kotlin 面板的错误文案唯一（L232），且没有批注失败文案', () => {
    expect(count(SHEET_KT_BODY, 'Text(tr(')).toBeGreaterThan(0);
    expect(SHEET_KT_BODY).toContain('if (error) Text(tr("无法生成摘录图片"), color = colors.error)');
    expect(SHEET_KT_BODY).not.toContain('无法保存批注');
    expect(SHEET_KT_BODY).not.toContain('请重试');
    expect(EXCERPT_FAILURE_MESSAGE).toBe('无法生成摘录图片');
    expect(EXCERPT_FILE_NAME).toBe('Ciallo-reading-moment.png');
    expect(SELECTION_KT).toContain('saveFile.launch("Ciallo-reading-moment.png")');
  });

  it('Kotlin 面板的 tr() 字面量全集 == iOS 面板的字面量全集（只多一个无障碍标签）', () => {
    // 两边都有「间接引用」：Kotlin 的标题是 `tr(if (editing) … else …)`，
    // iOS 的标题是 `tr(selectionSheetTitle(editing))`、错误文案是
    // `tr(EXCERPT_FAILURE_MESSAGE)`。这里把两边的间接引用都解析成字面量再比集合，
    // 避免「换了个写法就比不出来」。
    const kotlinLabels = new Set(trLiterals(SHEET_KT_BODY));
    expect(SHEET_KT_BODY).toContain('Text(tr(if (editing) "范围批注" else "正文选段"), Modifier.weight(1f),');
    kotlinLabels.add('范围批注');
    kotlinLabels.add('正文选段');

    const tsLabels = new Set(trLiterals(SHEET_TS));
    expect(SHEET_TS).toContain('tr(selectionSheetTitle(editing))');
    expect(SHEET_TS).toContain("tr(EXCERPT_FAILURE_MESSAGE)");
    tsLabels.add('范围批注');
    tsLabels.add('正文选段');
    tsLabels.add(EXCERPT_FAILURE_MESSAGE);
    // 间接引用必须真的指向 Kotlin 的那两个字面量，否则上面的 add 就成了自证。
    expect(selectionSheetTitle(true)).toBe('范围批注');
    expect(selectionSheetTitle(false)).toBe('正文选段');
    expect(EXCERPT_FAILURE_MESSAGE).toBe('无法生成摘录图片');

    const onlyInTs = [...tsLabels].filter((label) => !kotlinLabels.has(label));
    const onlyInKotlin = [...kotlinLabels].filter((label) => !tsLabels.has(label));
    expect(onlyInKotlin).toEqual([]);
    // Web 侧只允许一条无障碍标签（Kotlin 的进度圈没有 contentDescription）。
    expect(onlyInTs).toEqual(['处理中…']);
    expect(SHEET_TS).toContain("aria-label={tr('处理中…')}");
    expect(SHEET_TS).not.toContain('无法保存批注');
  });

  it('两条文案在两边词表里都查得到（Kotlin Strings.kt / iOS strings.ts）', () => {
    const labels = [...trLiterals(SHEET_KT_BODY), '范围批注', '正文选段', '处理中…'];
    for (const label of labels) {
      expect(STRINGS_KT, `Kotlin 词表缺 "${label}"`).toContain(`"${label}" to "`);
      expect(STRINGS_TS, `iOS 词表缺 "${label}"`).toContain(`["${label}"`);
    }
    expect(STRINGS_TS).not.toContain('无法保存批注');
  });

  it('空选段 / 一字符选段都走同一条「面板照开」路径（无第二套状态机）', () => {
    // 面板只有一个 error 布尔（Kotlin L116 `var error by remember { mutableStateOf(false) }`），
    // 空选段不会另起文案状态。
    expect(count(SHEET_KT_BODY, 'var error by remember { mutableStateOf(false) }')).toBe(1);
    expect(SHEET_TS).toMatch(/const \[failed, setFailed\] = useState\(false\);/);
    // `selectionExcerptEnabled` 是四个 isNotBlank 的唯一实现处。
    expect(SELECTION_TS).toContain('export function selectionExcerptEnabled');
    expect(count(SELECTION_TS, 'isBlankLikeKotlin(excerpt)')).toBe(1);
  });
});
