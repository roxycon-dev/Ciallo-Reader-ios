/**
 * readerDictionaryQuerySemantics.test.ts —— 词典「查什么词」的口径回归。
 *
 * 权威源一律先用 `androidReference()` 打开 Kotlin 原文取字面量，再与 TS 比对：
 *
 *   · `ReaderDictionarySheet.kt:194`
 *     `query = selectedText.text.substring(start, end).trim().take(120)`
 *     —— **先 substring、再 trim、最后 take(120)**，且 `trim()` / `isBlank()` 走
 *     `Char.isWhitespace()`（Java `Character.isWhitespace || isSpaceChar`），
 *     不是 JS 的 `String.prototype.trim` / `/\s/`。两个方向都有差：
 *       `\uFEFF`（BOM）：JS 当空白、Kotlin **不**；
 *       `\u001C`-`\u001F`：Kotlin 当空白、JS **不**。
 *   · `ReaderDictionarySheet.kt:95` / `:152` / `:162` / `:176` 的 `query.isBlank()` /
 *     `query.isNotBlank()` / `passage.isNotBlank()` 是同一套空白集 —— 面板壳
 *     （`src/ui/components/reader/ReaderDictionarySheet.tsx`）已按本轮改接走
 *     `isBlankLikeKotlin` / `trimLikeKotlin`（防抖 `eligible`、有道按钮可见性、
 *     「从正文选词」的 disabled、有道 URL 的 q）。下面「面板壳」两条用例把这件事钉死：
 *     一条读 Kotlin 原文断 `isBlank()` 口径，一条对**去注释后的源码**断「一个裸
 *     `.trim()` 都不剩」；改回 JS `trim()` 会一起变红。
 *   · `ReaderDictionarySheet.kt:63` `TextFieldValue(passage.take(1200))` 与
 *     `:197` `enabled = !selectedText.selection.collapsed`。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { androidReference } from '../helpers/androidReference';
import {
  DICTIONARY_QUERY_LIMIT,
  DICTIONARY_SELECTION_LIMIT,
  DICTIONARY_SHEET_MAX_HEIGHT,
  queryFromSelection,
  selectionQueryEnabled,
  dictionaryResultsState,
} from '@ui/reader/readerDictionarySheet';
import { isBlankLikeKotlin, trimLikeKotlin } from '@ui/reader/readerSelection';

const KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/reader/ReaderDictionarySheet.kt'),
  'utf8',
).replace(/\r/g, '');

/** 面板壳（本轮的编辑对象）。 */
const SHELL_TSX = readFileSync(
  path.resolve(import.meta.dirname, '../../src/ui/components/reader/ReaderDictionarySheet.tsx'),
  'utf8',
).replace(/\r/g, '');

/**
 * 去掉块注释与行注释，只留会真正执行的代码。
 *
 * 为什么必须先去注释：壳文件的头注释里**故意**写着 `query.trim() !== ''`（说明为什么
 * 不能用它），直接对原文 grep 会把那句解释当成「代码里还有 trim」的假阳性。
 * 壳文件里没有 `//` 出现在字符串字面量内的情形（URL 常量在 `readerDictionarySheet.ts`），
 * 因此 `//` 到行尾可以照剥。
 */
function codeOnly(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
}

/** 有词典、且不是 busy 的最小状态（用来把 `query.isBlank()` 那一支单独露出）。 */
function stateFor(query: string): string {
  return dictionaryResultsState({
    busy: false,
    dictionaries: [{ id: 'd', name: 'D', enabled: true }],
    query,
    loading: false,
    results: null,
  });
}

describe('Kotlin 原文锚点（ReaderDictionarySheet.kt）', () => {
  it('L194 的取词表达式逐字存在：substring → trim → take(120)', () => {
    expect(KT).toContain('query = selectedText.text.substring(start, end).trim().take(120)');
    expect(KT).toContain('val start = selectedText.selection.min');
    expect(KT).toContain('val end = selectedText.selection.max');
    expect(DICTIONARY_QUERY_LIMIT).toBe(120);
  });

  it('L197 无选区即禁用；L63 passage 只 take(1200)', () => {
    expect(KT).toContain('enabled = !selectedText.selection.collapsed');
    expect(KT).toContain('mutableStateOf(TextFieldValue(passage.take(1200)))');
    expect(DICTIONARY_SELECTION_LIMIT).toBe(1200);
    expect(selectionQueryEnabled(6, 10)).toBe(true);
    expect(selectionQueryEnabled(6, 6)).toBe(false);
    expect(selectionQueryEnabled(6, 5)).toBe(false);
  });

  it('L112 面板高度上限 620dp', () => {
    expect(KT).toContain('heightIn(max = 620.dp)');
    expect(DICTIONARY_SHEET_MAX_HEIGHT).toBe(620);
  });
});

describe('queryFromSelection 的 Kotlin trim 语义（L194）', () => {
  it('只取选中的那一段并 trim（不含上下文）', () => {
    expect(queryFromSelection('alpha beta gamma', 6, 10)).toBe('beta');
    expect(queryFromSelection('  alpha beta  ', 0, 14)).toBe('alpha beta');
    // 反向 / 越界由夹取兜住（`substring` 在 Kotlin 会抛，这里夹到合法区间）。
    expect(queryFromSelection('abcdef', 4, 1)).toBe('');
    expect(queryFromSelection('abcdef', 0, 999)).toBe('abcdef');
  });

  it('BOM 不算空白：Kotlin 会去查它，JS trim() 会把它抹掉', () => {
    // 这是**真分歧**的锚点：JS `' \uFEFF '.trim() === ''`，Kotlin isBlank() == false。
    expect(' \uFEFF '.trim()).toBe('');
    expect(trimLikeKotlin(' \uFEFF ')).toBe('\uFEFF');
    expect(isBlankLikeKotlin('\uFEFF')).toBe(false);
    expect(queryFromSelection('\uFEFFword', 0, 5)).toBe('\uFEFFword');
    expect(queryFromSelection('word\uFEFF', 0, 5)).toBe('word\uFEFF');
  });

  it('\\u001C-\\u001F 是 Kotlin 的空白、不是 JS 的', () => {
    // 反方向的差：Kotlin trim 会剥掉这四个分隔符，JS 不会。
    for (const code of ['\u001C', '\u001D', '\u001E', '\u001F']) {
      expect(code.trim()).toBe(code); // JS：原样
      expect(trimLikeKotlin(`${code}x${code}`)).toBe('x'); // Kotlin：剥掉
      expect(isBlankLikeKotlin(code)).toBe(true);
    }
  });

  it('take(120) 按 UTF-16 码元截断（Kotlin String.take）', () => {
    const long = 'x'.repeat(200);
    expect(queryFromSelection(long, 0, 200)).toHaveLength(120);
    // 先 trim 再截断：前导空白不占名额。
    expect(queryFromSelection(`   ${long}`, 0, 203)).toHaveLength(120);
  });
});

describe('空查询判定与 Kotlin 同口径（L95 / L162 / L176）', () => {
  it('常规空白 → idle（不画任何结果区）', () => {
    expect(stateFor('')).toBe('idle');
    expect(stateFor('   ')).toBe('idle');
    expect(stateFor('\n\t\u3000')).toBe('idle');
  });

  it('只含一个 BOM 的查询不是 idle（Kotlin 会继续往下走）', () => {
    // JS `'\uFEFF'.trim() === ''` —— 用 trim 判空会错判成 idle。
    expect('\uFEFF'.trim()).toBe('');
    expect(stateFor('\uFEFF')).toBe('results');
  });

  it('\\u001C-\\u001F 组成的查询是 idle（Kotlin 当空白）', () => {
    expect(stateFor('\u001C\u001D')).toBe('idle');
    expect('\u001C\u001D'.trim()).toBe('\u001C\u001D'); // JS 不认
  });

  it('busy 优先于一切；无启用词典次之', () => {
    expect(
      dictionaryResultsState({ busy: true, dictionaries: [], query: '', loading: false, results: null }),
    ).toBe('busy');
    expect(
      dictionaryResultsState({
        busy: false,
        dictionaries: [{ id: 'd', name: 'D', enabled: false }],
        query: 'abc',
        loading: false,
        results: null,
      }),
    ).toBe('empty');
  });
});

/* ══════════════ 面板壳的判空（.tsx）已改接 Kotlin 空白集 ══════════════ */

describe('面板壳 ReaderDictionarySheet.tsx 与 Kotlin 的空白集一致', () => {
  it('Kotlin 用的是 `isBlank()` / `isNotBlank()`，不是 `trim() == ""`（L95 / L152 / L162 / L176）', () => {
    // 四条判据在原文里逐字存在 —— 面板壳要对齐的就是它们。
    expect(KT).toContain('if (query.isBlank() || dictionaries.none { it.enabled } || busy) return@LaunchedEffect');
    expect(KT).toContain('}, enabled = passage.isNotBlank()) { Text(tr("从正文选词")) }');
    expect(KT).toContain('query.isBlank() -> Unit');
    expect(KT).toContain('if (query.isNotBlank()) {');
    // Kotlin 的 `isBlank()` 就是 `Char.isWhitespace()`，与 JS `trim()` 差在 BOM 与 \u001C-\u001F。
    expect(isBlankLikeKotlin('\uFEFF')).toBe(false); // Kotlin：不算空白
    expect('\uFEFF'.trim()).toBe(''); // JS：算空白
    expect(isBlankLikeKotlin('\u001C')).toBe(true); // Kotlin：算空白
    expect('\u001C'.trim()).toBe('\u001C'); // JS：不算空白
  });

  it('去注释后的源码里没有裸 `.trim()`：另三处判空都走 isBlankLikeKotlin / trimLikeKotlin', () => {
    const code = codeOnly(SHELL_TSX);
    // 前提自检：去注释真的生效（头注释里那句 `query.trim() !== ''` 必须已被剥掉）。
    expect(SHELL_TSX).toContain('用 `query.trim() !== \'\'` 却全判成空');
    expect(code).not.toContain('query.trim() !==');
    expect(code).not.toContain('selectionText.trim() ===');

    // 硬判据：一行 `.trim(` 都不许剩（`trimLikeKotlin(` 里没有 `.trim(`，不会假阳性）。
    expect(code.match(/\.trim\(/g) ?? []).toHaveLength(0);

    // 五处 consumer 全部改接到同一组 helper（L95 / L152 / L176 判空 + L179 URL 的 q + L62 初值）。
    expect(code).toContain(
      'const eligible = !isBlankLikeKotlin(query) && dictionaries.some((item) => item.enabled) && !busy;',
    );
    expect(code.match(/!isBlankLikeKotlin\(query\)/g) ?? []).toHaveLength(2); // useEffect 内 + 派生
    expect(code).toContain('disabled={isBlankLikeKotlin(selectionText)}');
    expect(code).toContain('{isBlankLikeKotlin(query) ? null : (');
    expect(code).toContain('encodeURIComponent(trimLikeKotlin(query))');
    // L62 `initialQuery.trim().take(120)` 也是 Kotlin 的 trim。
    expect(code).toContain("useState(trimLikeKotlin(props.initialQuery ?? '').slice(0, DICTIONARY_QUERY_LIMIT))");
    // 依赖从 `@ui/reader/readerSelection` 来，不是本地第二份实现。
    expect(code).toContain("import { isBlankLikeKotlin, trimLikeKotlin } from '@ui/reader/readerSelection';");
  });
});
