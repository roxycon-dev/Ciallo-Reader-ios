/**
 * readerSelectionSheetGeometry.test.ts —— 两个面板的**几何常量 → CSS** 闭环。
 *
 * 为什么需要这一层：`DICTIONARY_SHEET_MAX_HEIGHT` / `DICTIONARY_SHEET_PADDING` 以及
 * 选段的 610dp / `maxLines = 7` / `maxLines = 5` / `maxLines = 10` 这些数，此前只有
 * `tests/parity/*` 在断言「常量等于多少」，**没有任何东西**保证 CSS 里写的就是这个数。
 * 于是把 `.rdict { max-height: 620px }` 改成 700、或把 textarea 的 `rows={7}` 改成 6，
 * 全套测试仍是绿的，而面板在 WKWebView 里已经和 Android 对不上（10-dictionary /
 * 11-selection 两屏的观感差就是从这里来的）。
 *
 * 判据：Kotlin 原文的数值 → TS 常量 → CSS/JSX 字面量，三段同值。Kotlin 一律经
 * `androidReference()` 读（不抄本仓注释里的数）。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { androidReference } from '../helpers/androidReference';
import { DICTIONARY_SHEET_MAX_HEIGHT, DICTIONARY_SHEET_PADDING } from '@ui/reader/readerDictionarySheet';

const ROOT = path.resolve(import.meta.dirname, '../..');

function kotlin(relative: string): string {
  return readFileSync(androidReference(relative), 'utf8').replace(/\r/g, '');
}

function readText(relative: string): string {
  return readFileSync(path.join(ROOT, relative), 'utf8').replace(/\r/g, '');
}

const SELECTION_KT = kotlin('app/src/main/java/com/example/ui/reader/ReaderSelection.kt');
const DICTIONARY_KT = kotlin('app/src/main/java/com/example/ui/reader/ReaderDictionarySheet.kt');
const SELECTION_CSS = readText('src/styles/readerSelectionSheet.css');
const DICTIONARY_CSS = readText('src/styles/readerDictionarySheet.css');
const SELECTION_TSX = readText('src/ui/components/reader/ReaderSelectionSheet.tsx');
const DICTIONARY_TSX = readText('src/ui/components/reader/ReaderDictionarySheet.tsx');

describe('选段面板几何（ReaderSelection.kt:184-207）', () => {
  it('L184 `heightIn(max = 610.dp)` == CSS `max-height: 610px`', () => {
    expect(SELECTION_KT).toContain('Column(Modifier.fillMaxWidth().heightIn(max = 610.dp)');
    expect(SELECTION_CSS).toContain('max-height: 610px; /* L184 */');
  });

  it('L184 `padding(horizontal = 20.dp).padding(bottom = 16.dp)` == CSS 简写', () => {
    expect(SELECTION_KT).toContain('.padding(horizontal = 20.dp).padding(bottom = 16.dp))');
    expect(SELECTION_CSS).toContain('padding: 0 20px 16px; /* L184 */');
  });

  it('L191 只读选段 `maxLines = 7` == textarea `rows={7}` + `readOnly`', () => {
    expect(SELECTION_KT).toContain('readOnly = true, maxLines = 7,');
    expect(SELECTION_TSX).toContain('rows={7}');
    expect(SELECTION_TSX).toMatch(/\n\s+readOnly\n/);
  });

  it('L207 笔记 `maxLines = 5` == 笔记 textarea `rows={5}`', () => {
    expect(SELECTION_KT).toContain('maxLines = 5,');
    expect(SELECTION_TSX).toContain('rows={5}');
    // 两个 textarea 的行数不能混（选段 7 / 笔记 5）。
    expect(SELECTION_TSX.match(/rows=\{7\}/g) ?? []).toHaveLength(1);
    expect(SELECTION_TSX.match(/rows=\{5\}/g) ?? []).toHaveLength(1);
  });
});

describe('词典面板几何（ReaderDictionarySheet.kt:112-190）', () => {
  it('L112 `heightIn(max = 620.dp)` == 常量 == CSS `max-height: 620px`', () => {
    expect(DICTIONARY_KT).toContain('heightIn(max = 620.dp)');
    expect(DICTIONARY_SHEET_MAX_HEIGHT).toBe(620);
    expect(DICTIONARY_CSS).toContain('max-height: 620px; /* L112 */');
  });

  it('L112 `padding(start 20, end 20, bottom 14)` == 常量 == CSS 简写', () => {
    expect(DICTIONARY_KT).toContain('.padding(start = 20.dp, end = 20.dp, bottom = 14.dp)');
    expect(DICTIONARY_SHEET_PADDING).toEqual({ start: 20, end: 20, bottom: 14 });
    expect(DICTIONARY_CSS).toContain('padding: 0 20px 14px; /* L112 */');
  });

  it('L190 只读选段 `maxLines = 10` == textarea `rows={10}` + `readOnly`', () => {
    expect(DICTIONARY_KT).toContain('readOnly = true, maxLines = 10)');
    expect(DICTIONARY_TSX).toContain('rows={10}');
    expect(DICTIONARY_TSX).toMatch(/\n\s+readOnly\n/);
  });

  it('两个面板的高度上限互不相等（620 vs 610，别抄错）', () => {
    expect(DICTIONARY_SHEET_MAX_HEIGHT).not.toBe(610);
    expect(SELECTION_CSS).toContain('610px');
    expect(DICTIONARY_CSS).toContain('620px');
  });
});

describe('面板最大高度不写成会「吃掉高度」的 flex 简写', () => {
  it('两个容器都是 flex column + 明确 max-height（不是 max-height: 100%）', () => {
    for (const css of [SELECTION_CSS, DICTIONARY_CSS]) {
      expect(css).toMatch(/display:\s*flex;/);
      expect(css).toMatch(/flex-direction:\s*column;/);
      expect(css).toMatch(/max-height:\s*\d+px;/);
      expect(css).not.toMatch(/max-height:\s*100%/);
    }
  });

  it('滚动落在内部列表（`.rdict__list`）而不是面板本体，避免整块面板被推高', () => {
    expect(DICTIONARY_CSS).toMatch(/\.rdict__list\s*\{[^}]*overflow-y:\s*auto;/);
    // Kotlin L157 `Column(Modifier.weight(1f, fill = false).verticalScroll(...))`
    expect(DICTIONARY_KT).toContain('Column(Modifier.weight(1f, fill = false).verticalScroll(rememberScrollState()))');
  });
});
