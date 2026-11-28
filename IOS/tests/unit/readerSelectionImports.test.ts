/**
 * readerSelectionImports.test.ts —— `@ui/reader/readerSelection` 的**符号面**门禁。
 *
 * 本文件锁的是一个真发生过的事故：上一轮代理在把「选区跟踪」改名时只改了模块，
 * 没改调用方，于是出现过
 *
 *     Module '"@ui/reader/readerSelection"' has no exported member 'trackFieldSelection'
 *
 * 树后来回到绿色 —— 但「绿色」既可能是改名落地了，也可能是被整体回滚了。所以要有一条
 * 门禁直接量三件事，而不是靠 tsc 的间接信号：
 *
 *   ① **导入即存在**：`src/**` 与 `tests/**` 里所有 `from '@ui/reader/readerSelection'`
 *      的具名导入，逐个都要在该模块的导出集合里（多一个名字就红）；
 *   ② **改名后的名字真的在用**：`trackFieldSelection` 既被导出，也被面板的
 *      `select` / `keyup` / `pointerup` 三个入口接到真实调用上 —— 不是「导出着好看」；
 *   ③ **改名前的残渣不存在**：`LongPressKey` / `markFromHighlight` / `highlightsAt` /
 *      `SELECTION_DEFAULT_MARK_COLOR` 这些被重构孤立掉的符号不得复活（它们要么被
 *      删除、要么在 `@ui/reader/readerTextCoordinates` 有唯一实现）。
 *
 * Kotlin 锚点（每个断言都先读原文）：`ui/reader/ReaderSelection.kt` L108-110（
 * `remember(selection)`）、L118-120（`value.selection.min/max` + `substring`）。
 */
import { readFileSync, readdirSync } from 'node:fs';
import type { Dirent } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { androidReference } from '../helpers/androidReference';

const ROOT = path.resolve(import.meta.dirname, '../..');
const SELECTION_MOD = 'src/ui/reader/readerSelection.ts';
const SHEET_TS = 'src/ui/components/reader/ReaderSelectionSheet.tsx';

function readText(relative: string): string {
  return readFileSync(path.join(ROOT, relative), 'utf8').replace(/\r/g, '');
}

/** 递归列出 `src` / `tests` 下的 ts(x) 文件（跳过 node_modules 与产物目录）。 */
function sourceFiles(): readonly string[] {
  const out: string[] = [];
  const stack = ['src', 'tests'];
  while (stack.length > 0) {
    const rel = stack.pop() as string;
    let entries: readonly Dirent[];
    try {
      entries = readdirSync(path.join(ROOT, rel), { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const child = `${rel}/${entry.name}`;
      if (entry.isDirectory()) {
        if (['node_modules', 'dist', 'build', 'test-results'].includes(entry.name)) continue;
        stack.push(child);
      } else if (/\.(ts|tsx)$/.test(entry.name)) {
        out.push(child);
      }
    }
  }
  return out.sort();
}

/** 一个模块里所有 `export` 出来的名字。 */
function exportedNames(source: string): Set<string> {
  const names = new Set<string>();
  for (const match of source.matchAll(/^export (?:async )?(?:function|const|interface|type|class) (\w+)/gm)) {
    if (match[1] !== undefined) names.add(match[1]);
  }
  for (const match of source.matchAll(/^export \{ ([^}]+) \}/gm)) {
    for (const part of (match[1] ?? '').split(',')) {
      const name = part.trim().replace(/^type\s+/, '');
      if (name !== '') names.add(name);
    }
  }
  return names;
}

/** 某个文件里 `from '<specifier>'` 的具名导入。 */
function namedImports(source: string, specifier: string): readonly string[] {
  const names: string[] = [];
  const escaped = specifier.replace(/[/@.]/g, (ch) => `\\${ch}`);
  const re = new RegExp(`import\\s+(?:type\\s+)?\\{([^}]*)\\}\\s+from\\s+'${escaped}'`, 'g');
  for (const match of source.matchAll(re)) {
    for (const part of (match[1] ?? '').split(',')) {
      const name = part.trim().replace(/^type\s+/, '').split(/\s+as\s+/)[0] ?? '';
      if (name !== '') names.push(name);
    }
  }
  return names;
}

describe('@ui/reader/readerSelection 的符号面（改名事故的回归）', () => {
  const moduleSource = readText(SELECTION_MOD);
  const exports = exportedNames(moduleSource);
  const files = sourceFiles();

  it('模块确实导出了面板要的那批符号（含改名后的 trackFieldSelection）', () => {
    for (const name of [
      'ReaderTextSelection',
      'wordSelection',
      'resolveLongPress',
      'initialSelectionRange',
      'selectionRangeOf',
      'trackFieldSelection',
      'selectionExcerptEnabled',
      'selectionSheetTitle',
      'selectionActionsEnabled',
      'limitSelectionNote',
      'markPayload',
      'dismissSequence',
      'EXCERPT_FAILURE_MESSAGE',
      'EXCERPT_FILE_NAME',
    ]) {
      expect(exports.has(name), `@ui/reader/readerSelection 缺导出 ${name}`).toBe(true);
    }
    // 模块文件的真实路径（任务里写的是 `readerSelection*.ts` 通配）。
    expect(SELECTION_MOD).toBe('src/ui/reader/readerSelection.ts');
  });

  it('全仓任何 from "@ui/reader/readerSelection" 的具名导入都在导出集合里', () => {
    const missing: string[] = [];
    let importCount = 0;
    for (const file of files) {
      for (const name of namedImports(readText(file), '@ui/reader/readerSelection')) {
        importCount += 1;
        if (!exports.has(name)) missing.push(`${file} → ${name}`);
      }
    }
    expect(importCount).toBeGreaterThan(20); // 防规则空转
    expect(missing, `这些导入在模块里没有对应导出（改名漏改调用方）：\n${missing.join('\n')}`).toEqual([]);
  });

  it('面板的选区跟踪是**接线的**：三个入口都调到 trackFieldSelection', () => {
    const sheet = readText(SHEET_TS);
    // Kotlin L191-192：`OutlinedTextField(value, { value = it }, readOnly = true)` 的选区
    // 只能从控件自身读，DOM 侧对应 select / keyup / pointerup 三个事件。
    expect(sheet).toContain('onSelect={(event) => track(event.currentTarget)}');
    expect(sheet).toContain('onKeyUp={(event) => track(event.currentTarget)}');
    expect(sheet).toContain('onPointerUp={(event) => track(event.currentTarget)}');
    // `track` 内部必须真的走那条纯逻辑，而不是就地写一份折叠判断。
    expect(sheet).toContain('const next = trackFieldSelection(range, live, focused);');
    // 且结果要进 state（否则下一次渲染又回落到初值 = 拖手柄无效）。
    expect(sheet).toContain('setRememberedEdit({ key: selectionKey, start: next.start, end: next.end });');
    // Kotlin `readOnly = true` 只禁改文字，不禁改选区。
    expect(sheet).toMatch(/\n\s+readOnly\n/);
  });

  it('改名残渣不复活：被重构孤立的符号已删且没有第二份实现', () => {
    for (const retired of ['LongPressKey', 'markFromHighlight', 'highlightsAt', 'SELECTION_DEFAULT_MARK_COLOR']) {
      expect(exports.has(retired), `${retired} 已删除，不应再导出`).toBe(false);
      // 也不允许换个名字偷偷留在别人的文件里当第二份实现。
      const definition = new RegExp(`\\b(?:function|const|interface)\\s+${retired}\\b`);
      for (const file of files) {
        expect(definition.test(readText(file)), `${file} 里又出现了 ${retired} 的定义`).toBe(false);
      }
    }
    // 它们各自的**唯一**实现仍在原位（删除的是包装层，不是能力）。
    const coordinates = readText('src/ui/reader/readerTextCoordinates.ts');
    expect(coordinates).toContain('export function toReaderMark(');
    expect(coordinates).toContain('export const DEFAULT_MARK_COLOR');
  });

  it('Kotlin 锚点：选区来自 TextFieldValue.selection，每帧现算 substring', () => {
    const KT = readFileSync(
      androidReference('app/src/main/java/com/example/ui/reader/ReaderSelection.kt'),
      'utf8',
    ).replace(/\r/g, '');
    expect(KT).toContain('var value by remember(selection) {');
    expect(KT).toContain('val start = value.selection.min');
    expect(KT).toContain('val end = value.selection.max');
    expect(KT).toContain('val excerpt = value.text.substring(start, end)');
    // 面板壳的对应物：`range` 由 `selectionRangeOf`（现算）派生，初值走
    // `initialSelectionRange`（= `TextFieldValue(passage, TextRange(start, end))` 的夹取）。
    const sheet = readText(SHEET_TS);
    expect(sheet).toContain('initialSelectionRange({');
    expect(sheet).toContain('selectionRangeOf(initialPassage, rememberedEdit)');
    expect(sheet).toContain('const excerpt = range.excerpt;');
  });
});
