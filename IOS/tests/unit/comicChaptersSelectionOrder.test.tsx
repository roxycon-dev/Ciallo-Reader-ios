/**
 * comicChaptersSelectionOrder.test.tsx —— 「可选章集合」与右列五态同源的另外半边：
 * 多选工具栏 / 快捷胶囊 / 底栏计数全部按 `selectableIds` 收口。
 *
 * 权威源（`androidReference()` → `ui/ComicChaptersScreen.kt`）：
 *   · L197-204 `selectableChapters` / `selectableIds`（`!external && !downloaded && !downloading && !paused`）
 *   · L217-218 `effectiveSelection` / `allSelected`
 *   · L222-225 `toggleChapter` 的守卫
 *   · L325     `已选 ${effectiveSelection.size} 话`
 *   · L340-342 `全选 / 取消全选` + `enabled = selectableIds.isNotEmpty()`
 *   · L539-549 三个快捷胶囊的取值域
 *
 * 这些值原先各自从 `ordered` / `selectedChapterIds` 直接算，于是「下载完成的章节」
 * 仍能被勾上、仍进「下载 N 话」的分母。Kotlin 只有一张表，这里逐条钉住那张表。
 */
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { selectableChapterIdsOf } from '@ui/pages/ComicChaptersPage';

import { androidReference } from '../helpers/androidReference';

const KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/ComicChaptersScreen.kt'),
  'utf8',
).replace(/\r\n/g, '\n');

/** 只用到 `id` / `external`；其余字段由断言不触碰，故按 Kotlin 默认值补齐。 */
type Row = Parameters<typeof selectableChapterIdsOf>[0][number];

function row(id: string, external = false): Row {
  return {
    chapter: {
      id,
      title: `第 ${id} 话`,
      volume: null,
      order: 0,
      external,
      externalUrl: null,
    },
  } as Row;
}

const ROWS: readonly Row[] = [row('a'), row('b'), row('c', true), row('d')];

describe('ComicChaptersScreen.kt:197-204 —— selectableIds 的四个排除条件', () => {
  it('Kotlin 原文：外部链接 / 已下载 / 下载中 / 暂停中 四种都不可选', () => {
    expect(KT).toContain('val selectableChapters = remember(ordered, downloadedChapterIds, downloadingChapters, pausedChapters) {');
    expect(KT).toContain('!chapter.external && chapter.id !in downloadedChapterIds &&');
    expect(KT).toContain('chapter.id !in downloadingChapters && chapter.id !in pausedChapters');
    expect(KT).toContain('val selectableIds = remember(selectableChapters) { selectableChapters.map { it.chapter.id }.toSet() }');
  });

  it('四项分别单独排除（各自独立，不是只排除其中一项）', () => {
    const none = new Set<string>();
    // 基线：站外章 'c' 已排除，其余三项可选
    expect([...selectableChapterIdsOf(ROWS, none, none, none)]).toEqual(['a', 'b', 'd']);
    // 已下载
    expect([...selectableChapterIdsOf(ROWS, new Set(['a']), none, none)]).toEqual(['b', 'd']);
    // 下载中
    expect([...selectableChapterIdsOf(ROWS, none, new Set(['b']), none)]).toEqual(['a', 'd']);
    // 暂停中
    expect([...selectableChapterIdsOf(ROWS, none, none, new Set(['d']))]).toEqual(['a', 'b']);
    // 全排除 → 空集合（此时「全选」是禁用态、allSelected 为 false）
    expect([
      ...selectableChapterIdsOf(ROWS, new Set(['a']), new Set(['b']), new Set(['d'])),
    ]).toEqual([]);
  });

  it('保持 ordered 的顺序（快捷胶囊的取值域依赖它）', () => {
    expect([...selectableChapterIdsOf(ROWS, new Set<string>(), new Set<string>(), new Set<string>())]).toEqual([
      'a',
      'b',
      'd',
    ]);
  });
});

describe('ComicChaptersScreen.kt:217-342 —— 计数与「全选」都走 effectiveSelection', () => {
  it('Kotlin 原文：effectiveSelection 过滤 + allSelected 的充分必要条件', () => {
    expect(KT).toContain('val effectiveSelection = selectedChapterIds.filter { it in selectableIds }');
    expect(KT).toContain('val allSelected = selectableIds.isNotEmpty() && effectiveSelection.size == selectableIds.size');
    expect(KT).toContain('Text("已选 ${effectiveSelection.size} 话"');
    expect(KT).toContain('if (allSelected) tr("取消全选") else tr("全选")');
    expect(KT).toContain('onClick = { replaceSelection(if (allSelected) emptySet() else selectableIds) }');
    expect(KT).toContain('enabled = selectableIds.isNotEmpty()');
  });

  it('Kotlin 原文：三个快捷胶囊都按 selectableIds 收口', () => {
    expect(KT).toContain('replaceSelection(selectableChapters.filter {');
    expect(KT).toContain('replaceSelection(ordered.takeLast(10).map { it.chapter.id }.filter { it in selectableIds })');
    expect(KT).toContain('replaceSelection(selectableIds - selectedChapterIds.toSet())');
  });

  it('Kotlin 原文：toggleChapter 与 canSelect 是同一张表', () => {
    expect(KT).toContain('fun toggleChapter(id: String) {');
    expect(KT).toContain('if (id !in selectableIds) return');
    expect(KT).toContain('canSelect = chapter.id in selectableIds,');
    expect(KT).toContain('canSelect = g.chapterId in selectableIds,');
  });

  it('`allSelected` 的边界：空可选集合时即使一条也没选也不是「全选」', () => {
    const empty = [...selectableChapterIdsOf([row('c', true)], new Set<string>(), new Set<string>(), new Set<string>())];
    expect(empty).toEqual([]);
    // 与 Kotlin 的 `selectableIds.isNotEmpty() && …` 同义（空集合短路）
    const allSelected = (selectable: readonly string[], selected: readonly string[]): boolean =>
      selectable.length > 0 && selected.filter((id) => selectable.includes(id)).length === selectable.length;
    expect(allSelected(empty, [])).toBe(false);
    expect(allSelected(['a'], [])).toBe(false);
    expect(allSelected(['a'], ['a'])).toBe(true);
  });

  it('已下载的章节从「已选 N 话」里消失（旧实现按原始 selectedChapterIds 计数的回归钉子）', () => {
    const selected = ['a', 'b'];
    const selectable = [...selectableChapterIdsOf(ROWS, new Set(['a']), new Set<string>(), new Set<string>())];
    const effective = selected.filter((id) => selectable.includes(id));
    expect(effective).toEqual(['b']);
    // 分母也因此从 2 掉到 1 —— 底栏「下载 N 话」与顶栏「已选 N 话」同源
    expect(effective.length).toBe(1);
  });
});

describe('渲染层接线：页面组件真的用了这张表', () => {
  const SRC = readFileSync('src/ui/pages/ComicChaptersPage.tsx', 'utf8');

  it('ComicTopBar / ComicBottomBar / 三处回调都吃 effectiveSelection', () => {
    expect(SRC).toContain('selectedCount={effectiveSelection.size}');
    expect(SRC).toContain('const allSelected = selectableIds.size > 0 && effectiveSelection.size === selectableIds.size');
    expect(SRC).toContain('selectAllEnabled={selectableIds.size > 0}');
    expect(SRC).toContain('setSelectedChapterIds(allSelected ? new Set<string>() : new Set(selectableIds))');
    expect(SRC).toContain('chaptersInSelection(chapters, effectiveSelection)');
    // 反向断言：顶栏不再直接用原始选中数
    expect(SRC).not.toContain('selectedCount={selectedChapterIds.size}');
  });

  it('章节卡 / 神回卡都拿到 canSelect', () => {
    expect(SRC).toContain('canSelect={selectableIds.has(chapter.id)}');
    expect(SRC).toContain('canSelect={selectableIds.has(god.chapterId)}');
    expect(SRC).toContain('if (!selectableIds.has(chapterId)) return;');
  });

  it('三个快捷胶囊按 selectableIds 过滤', () => {
    const pills = SRC.slice(SRC.indexOf('className="cc-pills"'));
    expect(pills).toContain('quickSelectUnread(ordered, stateOnly).filter((id) => selectableIds.has(id))');
    expect(pills).toContain('quickSelectLastTen(ordered).filter((id) => selectableIds.has(id))');
    expect(pills).toContain('quickInvert(ordered, prev).filter((id) => selectableIds.has(id))');
  });
});
