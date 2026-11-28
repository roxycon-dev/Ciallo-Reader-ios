/**
 * sourceOrderingParity.test.ts —— Android 1.6.8 新增的「书源排序」三件套逐值对拍。
 *
 * Kotlin 权威（全部读 `androidReference()` 的真实原文）：
 *   · `source/SourceOrdering.kt`（13 行）—— `SourceSortMode` / `SourceOrdering.applyTo`
 *   · `ui/source/SourceOrderSheet.kt`（175 行）—— `label` / `symbol` / `SourceOrderEntry` /
 *     `SourceOrderSheet` 的展开逻辑与箭头移动
 *   · `source/storage/SourceStorage.kt` + `SharedPreferencesSourceStorage.kt` ——
 *     `getSourceOrdering` / `saveSourceOrdering` 的三个键
 *
 * 这批断言的价值：`applyTo` 的两条缺省值（`Long.MAX_VALUE` / `Int.MAX_VALUE`）与
 * `DEFAULT` 的「原样返回同一批元素」都是**只在特定数据上才看得出差别**的语义 ——
 * 写成 `sort((a,b) => a.diff - b.diff)` 在只有一个源时永远绿。
 */
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  INT_MAX_VALUE,
  LONG_MAX_VALUE,
  SOURCE_SORT_MODES,
  applySourceOrdering,
  createSourceOrdering,
} from '@core/source/sourceOrdering';
import {
  SOURCE_ORDER_CANCEL_LABEL,
  SOURCE_ORDER_LIST,
  SOURCE_ORDER_REORDER_TIP,
  SOURCE_ORDER_REORDER_TITLE,
  SOURCE_ORDER_SAVE_LABEL,
  SOURCE_ORDER_SHEET_TITLE,
  SOURCE_ORDER_SPEED_TIP,
  createSourceOrderEntry,
  label,
  moveSourceOrder,
  sourceOrderExtra,
  symbol,
  visibleOrderIds,
} from '@core/ui/sourceOrderSheet';

import { androidReference } from '../helpers/androidReference';

const ORDERING_KT = readFileSync(
  androidReference('app/src/main/java/com/example/source/SourceOrdering.kt'),
  'utf8',
);
const SHEET_KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/source/SourceOrderSheet.kt'),
  'utf8',
);
const STORAGE_IMPL_KT = readFileSync(
  androidReference('app/src/main/java/com/example/source/storage/SharedPreferencesSourceStorage.kt'),
  'utf8',
);

const src = (readonly: readonly { id: string; name: string }[]) => readonly;

describe('SourceOrdering.kt：枚举与数据类', () => {
  it('L3 `enum class SourceSortMode { DEFAULT, CUSTOM, SPEED }` —— 顺序即枚举序', () => {
    expect(ORDERING_KT).toContain('enum class SourceSortMode { DEFAULT, CUSTOM, SPEED }');
    expect([...SOURCE_SORT_MODES]).toEqual(['DEFAULT', 'CUSTOM', 'SPEED']);
  });

  it('L5-9 三个字段与默认值（mode = DEFAULT / 两个空集合）', () => {
    expect(ORDERING_KT).toContain('data class SourceOrdering(');
    expect(ORDERING_KT).toContain('val mode: SourceSortMode = SourceSortMode.DEFAULT,');
    expect(ORDERING_KT).toContain('val customIds: List<String> = emptyList(),');
    expect(ORDERING_KT).toContain('val speedMillis: Map<String, Long> = emptyMap(),');
    const ordering = createSourceOrdering();
    expect(ordering.mode).toBe('DEFAULT');
    expect(ordering.customIds).toEqual([]);
    expect(ordering.speedMillis).toEqual({});
  });
});

describe('SourceOrdering.kt：applyTo 三条分支', () => {
  const sources = src([
    { id: 'a', name: '源甲' },
    { id: 'b', name: '源乙' },
    { id: 'c', name: '源丙' },
  ]);

  it('L13 `SourceSortMode.DEFAULT -> sources` —— 原样返回，连顺序都不动', () => {
    expect(ORDERING_KT).toContain('SourceSortMode.DEFAULT -> sources');
    const ordering = createSourceOrdering({ mode: 'DEFAULT' });
    expect(applySourceOrdering(ordering, sources)).toEqual(sources);
    // 默认参 `mode: SourceSortMode = this.mode`：显式传 DEFAULT 时同样不动
    expect(applySourceOrdering(createSourceOrdering({ mode: 'CUSTOM', customIds: ['c'] }), sources, 'DEFAULT')).toEqual(
      sources,
    );
  });

  it('L14 `SPEED` 缺省 `Long.MAX_VALUE` —— 未测速的源排在最后且保持原序', () => {
    expect(ORDERING_KT).toContain('SourceSortMode.SPEED -> sources.sortedBy { speedMillis[it.id] ?: Long.MAX_VALUE }');
    const ordering = createSourceOrdering({ mode: 'SPEED', speedMillis: { b: 120, c: 40 } });
    expect(applySourceOrdering(ordering, sources).map((s) => s.id)).toEqual(['c', 'b', 'a']);
    // 全部未测速 → 顺序完全不变（稳定排序）
    expect(applySourceOrdering(createSourceOrdering({ mode: 'SPEED' }), sources).map((s) => s.id)).toEqual([
      'a',
      'b',
      'c',
    ]);
    expect(LONG_MAX_VALUE).toBe(Number.MAX_SAFE_INTEGER);
  });

  it('L16-18 `CUSTOM` 按 customIds 的位置排，缺省 `Int.MAX_VALUE` 接在末尾', () => {
    expect(ORDERING_KT).toContain('val positions = customIds.withIndex().associate { (index, id) -> id to index }');
    expect(ORDERING_KT).toContain('SourceSortMode.CUSTOM -> {');
    expect(ORDERING_KT).toContain('sources.sortedBy { positions[it.id] ?: Int.MAX_VALUE }');
    const ordering = createSourceOrdering({ mode: 'CUSTOM', customIds: ['c', 'a'] });
    // c → 0, a → 1，b 不在表里 → MAX_VALUE
    expect(applySourceOrdering(ordering, sources).map((s) => s.id)).toEqual(['c', 'a', 'b']);
    expect(INT_MAX_VALUE).toBe(2147483647);
    // 空 customIds → 全部 MAX_VALUE → 原序
    expect(applySourceOrdering(createSourceOrdering({ mode: 'CUSTOM' }), sources).map((s) => s.id)).toEqual([
      'a',
      'b',
      'c',
    ]);
  });

  it('`mode` 参数的默认值取 `this.mode`（L11 `mode: SourceSortMode = this.mode`）', () => {
    expect(ORDERING_KT).toContain('fun applyTo(sources: List<BookSource>, mode: SourceSortMode = this.mode): List<BookSource> {');
    const ordering = createSourceOrdering({ mode: 'CUSTOM', customIds: ['b'] });
    // 不传 mode → 用 ordering.mode（CUSTOM）
    expect(applySourceOrdering(ordering, sources).map((s) => s.id)).toEqual(['b', 'a', 'c']);
  });
});

describe('SourceOrderSheet.kt：模式标签与符号', () => {
  it('L51-55 `label()` 三条逐字', () => {
    expect(SHEET_KT).toContain('SourceSortMode.DEFAULT -> tr("默认排序")');
    expect(SHEET_KT).toContain('SourceSortMode.CUSTOM -> tr("自定义排序")');
    expect(SHEET_KT).toContain('SourceSortMode.SPEED -> tr("按加载速度")');
    expect(label('DEFAULT')).toBe('默认排序');
    expect(label('CUSTOM')).toBe('自定义排序');
    expect(label('SPEED')).toBe('按加载速度');
  });

  it('L57-61 `symbol()` 三条（Contents / Filter / Speed）', () => {
    expect(SHEET_KT).toContain('SourceSortMode.DEFAULT -> WenkuSymbol.Contents');
    expect(SHEET_KT).toContain('SourceSortMode.CUSTOM -> WenkuSymbol.Filter');
    expect(SHEET_KT).toContain('SourceSortMode.SPEED -> WenkuSymbol.Speed');
    expect(symbol('DEFAULT')).toBe('contents');
    expect(symbol('CUSTOM')).toBe('filter');
    expect(symbol('SPEED')).toBe('speed');
  });
});

describe('SourceOrderSheet.kt：入口行与展开内容', () => {
  it('L64-86 `SourceOrderEntry` 的行标题是「书源排序」，右侧是当前模式的 label', () => {
    expect(SHEET_KT).toContain('internal fun SourceOrderEntry(mode: SourceSortMode, onClick: () -> Unit) {');
    expect(SHEET_KT).toContain('Text(tr("书源排序"), Modifier.weight(1f), style = MaterialTheme.typography.titleSmall)');
    expect(SHEET_KT).toContain('Text(it.label(), style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)');
    let clicked = 0;
    const entry = createSourceOrderEntry('SPEED', () => { clicked += 1; });
    expect(entry.title).toBe('书源排序');
    expect(entry.value).toBe('按加载速度');
    entry.onClick();
    expect(clicked).toBe(1);
  });

  it('L126-136 展开判定：DEFAULT 不展开、SPEED 给说明、CUSTOM 给「调整顺序」', () => {
    expect(SHEET_KT).toContain('SourceSortMode.DEFAULT -> Unit');
    expect(SHEET_KT).toContain('SourceSortMode.SPEED -> Text(tr("按实际搜索的成功响应耗时排序，未测量的书源排在后面。"),');
    expect(SHEET_KT).toContain('SourceSortMode.CUSTOM -> WenkuTextButton(tr("调整顺序"), {');
    // `enabled = sources.size > 1`
    expect(SHEET_KT).toContain('}, Modifier.fillMaxWidth(), enabled = sources.size > 1, wenkuSymbol = WenkuSymbol.Up)');

    expect(sourceOrderExtra('DEFAULT', 5)).toBe('none');
    expect(sourceOrderExtra('SPEED', 5)).toBe('speedTip');
    expect(sourceOrderExtra('CUSTOM', 5)).toBe('reorder');
    // 只有一个源时「调整顺序」不可点 → 等于不展开
    expect(sourceOrderExtra('CUSTOM', 1)).toBe('none');
    expect(sourceOrderExtra('CUSTOM', 0)).toBe('none');
  });

  it('L101 / L128 / L138 / L141 / L166 / L170 六条文案逐字', () => {
    expect(SHEET_KT).toContain('WenkuActionSheet(tr("书源排序"), onDismiss = onDismiss, requestDismiss = closing,');
    expect(SHEET_KT).toContain('Text(tr("用箭头移动书源，保存后立即生效。"),');
    expect(SHEET_KT).toContain('Text(tr("调整顺序"), style = MaterialTheme.typography.titleMedium)');
    expect(SHEET_KT).toContain('WenkuTextButton(tr("保存顺序"), {');
    expect(SHEET_KT).toContain('WenkuTextButton(tr("取消"), { editing = false }, Modifier.fillMaxWidth(), wenkuSymbol = WenkuSymbol.Close)');
    expect(SOURCE_ORDER_SHEET_TITLE).toBe('书源排序');
    expect(SOURCE_ORDER_SPEED_TIP).toBe('按实际搜索的成功响应耗时排序，未测量的书源排在后面。');
    expect(SOURCE_ORDER_REORDER_TITLE).toBe('调整顺序');
    expect(SOURCE_ORDER_REORDER_TIP).toBe('用箭头移动书源，保存后立即生效。');
    expect(SOURCE_ORDER_SAVE_LABEL).toBe('保存顺序');
    expect(SOURCE_ORDER_CANCEL_LABEL).toBe('取消');
  });

  it('L144 列表几何：`heightIn(max = 300.dp)` + `spacedBy(5.dp)` + 圆角 14 + surfaceVariant@.48', () => {
    expect(SHEET_KT).toContain('Modifier.fillMaxWidth().heightIn(max = 300.dp),');
    expect(SHEET_KT).toContain('verticalArrangement = Arrangement.spacedBy(5.dp),');
    expect(SHEET_KT).toContain('shape = RoundedCornerShape(14.dp), tint = surface.surfaceVariant.copy(alpha = .48f),');
    expect(SOURCE_ORDER_LIST.maxHeightDp).toBe(300);
    expect(SOURCE_ORDER_LIST.spacingDp).toBe(5);
    expect(SOURCE_ORDER_LIST.cornerDp).toBe(14);
    expect(SOURCE_ORDER_LIST.tintAlpha).toBe(0.48);
    expect(SOURCE_ORDER_LIST.paddingStartDp).toBe(10);
  });
});

describe('SourceOrderSheet.kt：可见列表与箭头移动', () => {
  const sources = src([
    { id: 'a', name: '甲' },
    { id: 'b', name: '乙' },
    { id: 'c', name: '丙' },
  ]);

  it('L139-140 `draft.filter(names::containsKey)` —— 已删掉的源不留空行', () => {
    expect(SHEET_KT).toContain('val names = sources.associate { it.id to it.name }');
    expect(SHEET_KT).toContain('val visible = draft.filter(names::containsKey)');
    expect(visibleOrderIds(['c', 'ghost', 'a'], sources)).toEqual(['c', 'a']);
    expect(visibleOrderIds([], sources)).toEqual([]);
  });

  it('L157-161 上移 / 下移是 `add(index ∓ 1, removeAt(index))`', () => {
    expect(SHEET_KT).toContain('onClick = { draft = visible.toMutableList().apply { add(index - 1, removeAt(index)) } },');
    expect(SHEET_KT).toContain('onClick = { draft = visible.toMutableList().apply { add(index + 1, removeAt(index)) } },');
    expect(SHEET_KT).toContain('enabled = index > 0, wenkuSymbol = WenkuSymbol.ArrowUp)');
    expect(SHEET_KT).toContain('enabled = index < visible.lastIndex, wenkuSymbol = WenkuSymbol.ArrowDown)');
    expect(moveSourceOrder(['a', 'b', 'c'], 1, 'up')).toEqual(['b', 'a', 'c']);
    expect(moveSourceOrder(['a', 'b', 'c'], 1, 'down')).toEqual(['a', 'c', 'b']);
    // 越界（Kotlin 靠 `enabled` 守卫）原样返回
    expect(moveSourceOrder(['a', 'b', 'c'], 0, 'up')).toEqual(['a', 'b', 'c']);
    expect(moveSourceOrder(['a', 'b', 'c'], 2, 'down')).toEqual(['a', 'b', 'c']);
    expect(moveSourceOrder(['a'], 5, 'up')).toEqual(['a']);
  });

  it('移动不修改入参（Kotlin 是 `toMutableList()` 的副本）', () => {
    const draft = ['a', 'b', 'c'];
    moveSourceOrder(draft, 0, 'down');
    expect(draft).toEqual(['a', 'b', 'c']);
  });
});

describe('SharedPreferencesSourceStorage.kt：三个排序键', () => {
  it('L41 `saveSourceOrdering` 一次 commit 写三个键并清掉 sort_default', () => {
    expect(STORAGE_IMPL_KT).toContain('override suspend fun saveSourceOrdering(ordering: SourceOrdering) = withContext(Dispatchers.IO) {');
    expect(STORAGE_IMPL_KT).toContain('.putString("sort_mode", ordering.mode.name)');
    expect(STORAGE_IMPL_KT).toContain('.remove("sort_default")');
    expect(STORAGE_IMPL_KT).toContain('.putString("sort_custom", JSONArray(ordering.customIds).toString())');
    expect(STORAGE_IMPL_KT).toContain('.putString("sort_speed", JSONObject(ordering.speedMillis).toString())');
  });

  it('L18-33 `getSourceOrdering` 的读法与四道容错', () => {
    expect(STORAGE_IMPL_KT).toContain('override suspend fun getSourceOrdering(): SourceOrdering = withContext(Dispatchers.IO) {');
    // ① 数组解析失败 → emptyList()
    expect(STORAGE_IMPL_KT).toContain('}.getOrDefault(emptyList())');
    // ② 速度表里负数被过滤
    expect(STORAGE_IMPL_KT).toContain('.filterValues { it >= 0 }');
    // ③ 未知的 mode 名 → DEFAULT
    expect(STORAGE_IMPL_KT).toContain('SourceSortMode.entries.firstOrNull { it.name == prefs.getString("sort_mode", null) }');
    // ④ 没有 sort_custom 时回落到 sort_default（旧版键）
    expect(STORAGE_IMPL_KT).toContain('readOrder("sort_custom").ifEmpty { readOrder("sort_default") }');
  });
});
