/**
 * bookSpanAndPageCurlParity.test.ts —— 书内 span 上色（`ui/reader/BookSpanLayout.kt` 60 行）
 * + 卷页多边形（`eu/wewox/pagecurl/utils/Polygon.kt` 48 行）
 * + 鼠标滚轮缩放（`net/engawapg/lib/zoomable/DetectMouseWheelZoom.kt` 30 行）
 * 的 8 条 `named` 声明。
 *
 *   | Kotlin:行 | 声明                               | iOS 侧                                       |
 *   |---|---|---|
 *   | L18  | `layoutBookSpans(chapter, indent)`   | `@ui/reader/bookSpanLayout` 的同名函数         |
 *   | L28  | `bookSpanRanges(spans, offset, len)`  | 同名                                          |
 *   | L33  | `Modifier.addBookSpans(...)`         | `addBookSpans`（返回同样的区间）                |
 *   | L37  | `bookSpanStyle(flags)`               | 同名（位标志 → 样式投影）                       |
 *   | L6   | `class Polygon(vertices)`            | `@core/pagecurl/pageCurl` 的 `Polygon`         |
 *   | L8   | `SCROLL_TO_ZOOM_RATE`                | `@core/zoom/zoomState` 的 `SCROLL_TO_ZOOM_RATE` |
 *   | L9   | `MIN_ZOOM`（private）                | `MOUSE_WHEEL_MIN_ZOOM`（改名）                  |
 *   | L10  | `MAX_ZOOM`（private）                | `MOUSE_WHEEL_MAX_ZOOM`（改名）                  |
 *
 * 三条容易错的点，本文件全部钉住：
 *   ① `bookSpanStyle` 的 `Heading` 是 **1.18em**、`Super`/`Sub` 是 **.75em**（两套独立机制）；
 *   ② `BookSpanRanges` 的 `start >= end` 必须丢弃（否则 `addStyle` 抛 IllegalArgumentException）；
 *   ③ `Polygon.offset` 的顶点法线是**相邻两条边的法线之和再归一化**，不是单边法线。
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { BookTextStyle, decodeBookSpans } from '@core/data/formattedBookText';
import { Polygon } from '@core/pagecurl/pageCurl';
import {
  MOUSE_WHEEL_MAX_ZOOM,
  MOUSE_WHEEL_MIN_ZOOM,
  SCROLL_TO_ZOOM_RATE,
  mouseWheelZoomFactor,
} from '@core/zoom/zoomState';
import { addBookSpans, bookSpanRanges, bookSpanStyle, layoutBookSpans } from '@ui/reader/bookSpanLayout';

import { androidReference } from '../helpers/androidReference';

const KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/reader/BookSpanLayout.kt'),
  'utf8',
);
const POLY_KT = readFileSync(
  androidReference('app/src/main/java/eu/wewox/pagecurl/utils/Polygon.kt'),
  'utf8',
);
const WHEEL_KT = readFileSync(
  androidReference('app/src/main/java/net/engawapg/lib/zoomable/DetectMouseWheelZoom.kt'),
  'utf8',
);

describe('BookSpanLayout.kt L18-26：layoutBookSpans 的缩进重算', () => {
  it('未开缩进或没有 span → 原样返回（不做整表重建）', () => {
    expect(KT).toContain('val spans = decodeBookSpans(chapter?.formatting)');
    expect(KT).toContain('if (!indent || spans.isEmpty()) return spans');

    // 无 formatting → 空数组
    expect(layoutBookSpans(null, true)).toEqual([]);
    expect(layoutBookSpans({ formatting: null } as never, true)).toEqual([]);
    // 有 span 但不开缩进 → 坐标不动（formatting 是 `start,end,style;…` 的编码）
    const chapter = { content: '第一段\n第二段', formatting: '0,2,1' } as never;
    const plain = layoutBookSpans(chapter, false);
    expect(plain).toEqual(decodeBookSpans('0,2,1'));
    expect(plain).toHaveLength(1);
  });

  it('开缩进时起点含缩进、终点不含（否则高亮会吃掉下一段的全角空格）', () => {
    expect(KT).toContain('it.copy(start = coordinates.display(it.start), end = coordinates.display(it.end, includeIndent = false))');

    // 两段文字、都还没有全角缩进 → 每段各插 2 个全角空格
    // 原文 "AAA\nBBB"：插入点 = [0, 4]（段 0 段首、段 1 段首）
    const chapter = { content: 'AAA\nBBB', formatting: '0,6,1' } as never;
    const shifted = layoutBookSpans(chapter, true);
    expect(shifted).toHaveLength(1);
    const span = shifted[0]!;
    // 起点 0 恰在段 0 段首 → includeIndent=true → 含本段缩进 → 0 + 2
    expect(span.start).toBe(2);
    // 终点 6 在段 1 内部（不在插入点上）→ 两个插入点都在它之前 → 6 + 4
    expect(span.end).toBe(10);
  });

  it('端点正好落在段首时，终点那一侧**不含**该段缩进（两端不对称的全部意义）', () => {
    // span 覆盖原文 [0, 4)：终点 4 正是段 1 的段首
    const spans = layoutBookSpans({ content: 'AAA\nBBB', formatting: '0,4,1' } as never, true);
    const span = spans[0]!;
    // 起点 0 含段 0 的缩进 → 2
    expect(span.start).toBe(2);
    // 终点 4 恰在段 1 段首，但 includeIndent=false → **不含**段 1 的缩进 → 4 + 2 = 6
    expect(span.end).toBe(6);
    // 若终点也含缩进就会是 8 —— 那正好会把下一段的两个全角空格吃掉
    expect(span.end).not.toBe(8);
  });

  it('已经带全角缩进的段落不再重复插入缩进', () => {
    // 段 0 已缩进（不插）、段 1 未缩进（插 2）
    const chapter = { content: '\u3000\u3000AAA\nBBB', formatting: '7,9,1' } as never;
    const shifted = layoutBookSpans(chapter, true);
    const span = shifted[0]!;
    // 原文 7 = 段 1 的第 1 个字符 → 只跨过段 1 的插入点（段 0 不插）
    // 段 1 的起始偏移是 6（两个全角空格 + AAA = 5 字符 + \n），插入点也在 6
    expect(span.start).toBe(7 + 2);
    expect(span.end).toBe(9 + 2);
  });
});

describe('BookSpanLayout.kt L28-31：bookSpanRanges 的裁剪与丢弃', () => {
  it('先取交叠再裁到块内，start >= end 的丢弃', () => {
    expect(KT).toContain('spansIn(spans, offset, offset + length).map { span ->');
    expect(KT).toContain('AnnotatedString.Range(bookSpanStyle(span.style), maxOf(span.start - offset, 0), minOf(span.end - offset, length))');
    expect(KT).toContain('.filter { it.start < it.end }.toList()');

    // span 覆盖原文 5..10，块从 4 起、长 10
    const spans = [{ start: 5, end: 10, style: BookTextStyle.Bold }];
    const ranges = bookSpanRanges(spans, 4, 10);
    expect(ranges).toHaveLength(1);
    expect(ranges[0]!.start).toBe(1);
    expect(ranges[0]!.end).toBe(6);
    expect(ranges[0]!.style).toBe(BookTextStyle.Bold);
  });

  it('完全落在块外的 span 不产生区间', () => {
    const spans = [{ start: 100, end: 200, style: BookTextStyle.Italic }];
    expect(bookSpanRanges(spans, 0, 10)).toEqual([]);
  });

  it('块边界正好切掉整条时不留 start === end 的空区间', () => {
    // span 恰好终止于块的起点 → 交叠为空
    const spans = [{ start: 0, end: 5, style: BookTextStyle.Bold }];
    expect(bookSpanRanges(spans, 5, 10)).toEqual([]);
    // 每个结果都满足 start < end
    for (const r of bookSpanRanges([{ start: 0, end: 100, style: 1 }], 3, 7)) {
      expect(r.start).toBeLessThan(r.end);
    }
  });
});

describe('BookSpanLayout.kt L33-35：addBookSpans 与 bookSpanRanges 同源', () => {
  it('addBookSpans 就是 bookSpanRanges 的结果（不另算一次）', () => {
    expect(KT).toContain('internal fun AnnotatedString.Builder.addBookSpans(spans: List<BookTextSpan>, offset: Int, length: Int) {');
    expect(KT).toContain('for (range in bookSpanRanges(spans, offset, length)) addStyle(range.item, range.start, range.end)');

    const spans = [
      { start: 0, end: 4, style: BookTextStyle.Bold },
      { start: 6, end: 12, style: BookTextStyle.Underline },
    ];
    expect(addBookSpans(spans, 2, 8)).toEqual(bookSpanRanges(spans, 2, 8));
  });
});

describe('BookSpanLayout.kt L37-59：bookSpanStyle 的位标志映射', () => {
  it('十个位标志的映射：Bold / Italic|Quote / Code|Table / Heading / Super|Sub / Underline / Strike', () => {
    expect(KT).toContain('fun has(flag: Int) = flags and flag != 0');
    expect(KT).toContain('fontWeight = FontWeight.Bold.takeIf { has(Bold) },');
    expect(KT).toContain('fontStyle = FontStyle.Italic.takeIf { has(Italic) || has(Quote) },');
    expect(KT).toContain('fontFamily = FontFamily.Monospace.takeIf { has(Code) || has(Table) },');
    expect(KT).toContain('has(Heading) -> 1.18.em');
    expect(KT).toContain('has(Super) || has(Sub) -> .75.em');

    // 逐位核对（客户端按位与实现）
    expect(bookSpanStyle(BookTextStyle.Bold).bold).toBe(true);
    expect(bookSpanStyle(BookTextStyle.Bold).italic).toBe(false);
    expect(bookSpanStyle(BookTextStyle.Italic).italic).toBe(true);
    // Quote 复用斜体
    expect(bookSpanStyle(BookTextStyle.Quote).italic).toBe(true);
    // Code / Table 复用等宽
    expect(bookSpanStyle(BookTextStyle.Code).monospace).toBe(true);
    expect(bookSpanStyle(BookTextStyle.Table).monospace).toBe(true);
    expect(bookSpanStyle(BookTextStyle.Underline).underline).toBe(true);
    expect(bookSpanStyle(BookTextStyle.Strike).strikeThrough).toBe(true);
    // 空标志 → 全默认
    const none = bookSpanStyle(0);
    expect(none).toEqual({
      bold: false,
      italic: false,
      monospace: false,
      fontScale: 1,
      baselineShift: null,
      underline: false,
      strikeThrough: false,
    });
  });

  it('Heading → 1.18 倍字号但**不**自动加粗（粗体由 Bold 位单独给）', () => {
    expect(bookSpanStyle(BookTextStyle.Heading).fontScale).toBe(1.18);
    expect(bookSpanStyle(BookTextStyle.Heading).bold).toBe(false);
    // 标题在 tagFlags 里是 Heading or Bold —— 组合位两者都开
    const combined = bookSpanStyle(BookTextStyle.Heading | BookTextStyle.Bold);
    expect(combined.fontScale).toBe(1.18);
    expect(combined.bold).toBe(true);
  });

  it('Super/Sub → 0.75 倍字号 + 上下标基线（两套独立机制）', () => {
    const sup = bookSpanStyle(BookTextStyle.Super);
    expect(sup.fontScale).toBe(0.75);
    expect(sup.baselineShift).toBe('super');
    const sub = bookSpanStyle(BookTextStyle.Sub);
    expect(sub.fontScale).toBe(0.75);
    expect(sub.baselineShift).toBe('sub');
    // Super 与 Sub 同时置位时 Super 优先（Kotlin `when` 的第一支）
    expect(bookSpanStyle(BookTextStyle.Super | BookTextStyle.Sub).baselineShift).toBe('super');
  });

  it('下划线 + 删除线可同时存在（TextDecoration.combine）', () => {
    expect(KT).toContain('textDecoration = if (decoration.isEmpty()) null else TextDecoration.combine(decoration)');
    const both = bookSpanStyle(BookTextStyle.Underline | BookTextStyle.Strike);
    expect(both.underline).toBe(true);
    expect(both.strikeThrough).toBe(true);
  });
});

describe('Polygon.kt L6-42：顶点法线外扩', () => {
  it('translate 逐顶点平移，返回新实例（不改原对象）', () => {
    expect(POLY_KT).toContain('internal data class Polygon(val vertices: List<Offset>) {');
    expect(POLY_KT).toContain('fun translate(offset: Offset): Polygon =');
    expect(POLY_KT).toContain('Polygon(vertices.map { it + offset })');

    const square = new Polygon([
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
      { x: 0, y: 10 },
    ]);
    const moved = square.translate({ x: 5, y: -3 });
    expect(moved.vertices).toEqual([
      { x: 5, y: -3 },
      { x: 15, y: -3 },
      { x: 15, y: 7 },
      { x: 5, y: 7 },
    ]);
    // 原对象不变
    expect(square.vertices[0]).toEqual({ x: 0, y: 0 });
  });

  it('offset：顶点法线 = 相邻两条边法线之和再归一化（不是单边法线）', () => {
    expect(POLY_KT).toContain('val edge = vertices[index(it + 1)] - vertices[index(it)]');
    expect(POLY_KT).toContain('Offset(edge.y, -edge.x).normalized()');
    expect(POLY_KT).toContain('(edgeNormals[index(it - 1)] + edgeNormals[index(it)]).normalized()');

    // 轴对齐正方形，外扩 2：四个角都应沿对角线外移 2px
    const square = new Polygon([
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
      { x: 0, y: 10 },
    ]);
    const grown = square.offset(2);
    // 顶点 0 的两条相邻边法线分别是 (0,-1) 与 (-1,0) → 和 (-1,-1) 归一化 → (-√½,-√½)
    expect(grown.vertices[0]!.x).toBeCloseTo(-Math.SQRT1_2 * 2, 9);
    expect(grown.vertices[0]!.y).toBeCloseTo(-Math.SQRT1_2 * 2, 9);
    // 四个角对称
    expect(grown.vertices[2]!.x).toBeCloseTo(10 + Math.SQRT1_2 * 2, 9);
    expect(grown.vertices[2]!.y).toBeCloseTo(10 + Math.SQRT1_2 * 2, 9);
  });

  it('offset(0) 不改变顶点；负值向内收', () => {
    const square = new Polygon([
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
      { x: 0, y: 10 },
    ]);
    expect(square.offset(0).vertices).toEqual(square.vertices);
    // 内收：边长变短
    const shrunk = square.offset(-1);
    expect(shrunk.vertices[1]!.x).toBeLessThan(10);
    expect(shrunk.vertices[1]!.x).toBeGreaterThan(0);
  });

  it('退化边（零长度）归一化不产生 NaN', () => {
    expect(POLY_KT).toContain('val distance = getDistance()');
    expect(POLY_KT).toContain('return if (distance != 0f) this / distance else this');
    const degenerate = new Polygon([
      { x: 0, y: 0 },
      { x: 0, y: 0 },
      { x: 0, y: 0 },
    ]);
    const out = degenerate.offset(3);
    for (const v of out.vertices) {
      expect(Number.isFinite(v.x)).toBe(true);
      expect(Number.isFinite(v.y)).toBe(true);
    }
  });

  it('toPath 输出闭合折线（M 起、L 续，不带 Z —— 与 Kotlin Path 行为一致）', () => {
    expect(POLY_KT).toContain('fun toPath(): Path =');
    expect(POLY_KT).toContain('if (index == 0) {');
    expect(POLY_KT).toContain('moveTo(vertex.x, vertex.y)');

    const p = new Polygon([
      { x: 0, y: 0 },
      { x: 1, y: 2 },
    ]).toPath();
    expect(p.startsWith('M')).toBe(true);
    expect(p.includes('L')).toBe(true);
    expect(p.endsWith('Z')).toBe(false);
  });

  it('index 是双向取模（含负数）', () => {
    expect(POLY_KT).toContain('private fun index(i: Int) = ((i % size) + size) % size');
    // 通过 offset 的循环相邻关系间接验证：单点多边形不抛
    const single = new Polygon([{ x: 3, y: 4 }]);
    expect(() => single.offset(1)).not.toThrow();
    expect(single.toPath()).toBe('M3 4');
  });
});

describe('DetectMouseWheelZoom.kt L8-10：滚轮缩放的三个常量', () => {
  it('SCROLL_TO_ZOOM_RATE = -0.3f（原样同名）', () => {
    expect(WHEEL_KT).toContain('internal const val SCROLL_TO_ZOOM_RATE = -0.3f');
    expect(SCROLL_TO_ZOOM_RATE).toBe(-0.3);
  });

  it('MIN_ZOOM / MAX_ZOOM 是 private，端口改名为 MOUSE_WHEEL_MIN/MAX_ZOOM（值不变）', () => {
    expect(WHEEL_KT).toContain('private const val MIN_ZOOM = 0.66f');
    expect(WHEEL_KT).toContain('private const val MAX_ZOOM = 1.5f');
    expect(MOUSE_WHEEL_MIN_ZOOM).toBe(0.66);
    expect(MOUSE_WHEEL_MAX_ZOOM).toBe(1.5);
  });

  it('缩放系数 = (1 + deltaY * rate).coerceIn(0.66, 1.5)', () => {
    expect(WHEEL_KT).toContain('val zoom = (1f + change.scrollDelta.y * SCROLL_TO_ZOOM_RATE).coerceIn(MIN_ZOOM, MAX_ZOOM)');
    // deltaY = 0 → 无缩放
    expect(mouseWheelZoomFactor(0)).toBeCloseTo(1, 12);
    // 上滚（负 delta）→ 放大：1 + (-1)(-0.3) = 1.3
    expect(mouseWheelZoomFactor(-1)).toBeCloseTo(1.3, 12);
    // 下滚（正 delta）→ 缩小：1 + 1*(-0.3) = 0.7
    expect(mouseWheelZoomFactor(1)).toBeCloseTo(0.7, 12);
    // 夹紧到上限 / 下限
    expect(mouseWheelZoomFactor(-100)).toBe(MOUSE_WHEEL_MAX_ZOOM);
    expect(mouseWheelZoomFactor(100)).toBe(MOUSE_WHEEL_MIN_ZOOM);
  });

  it('zoom === 1 时不派发事件（Kotlin `if (zoom == 1f) continue`）', () => {
    expect(WHEEL_KT).toContain('if (zoom == 1f) continue');
    // deltaY 为 0 时系数恰好 1 → 调用方跳过
    expect(mouseWheelZoomFactor(0) === 1).toBe(true);
  });

  it('只在 Scroll 事件 + canZoom 放行时处理，处理完 consume', () => {
    expect(WHEEL_KT).toContain('if (event.type != PointerEventType.Scroll) continue');
    expect(WHEEL_KT).toContain('if (!canZoom(event.keyboardModifiers)) continue');
    expect(WHEEL_KT).toContain('change.consume()');
  });
});
