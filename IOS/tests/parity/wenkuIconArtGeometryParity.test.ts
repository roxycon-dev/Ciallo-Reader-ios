/**
 * wenkuIconArtGeometryParity.test.ts —— `ui/wenku/WenkuIconArt.kt` 里批次 8 的 6 条 named 声明。
 *
 *   L140 `data class WenkuIconPose(symbol, variant = 0f, active = 0f)`  → `WenkuIconPose`
 *   L147 `data class WenkuIconStroke(path, fill, opacity, width)`      → `WenkuIconStroke`
 *   L248 `class WenkuMat(a,b,c,d,e,f)`（2D 仿射）                       → `WenkuMat`（`iconMotion.ts`，由 `iconArt.ts` 转出）
 *   L285 `class WenkuTrace(matrix)`（写入即时套矩阵）                   → `WenkuTrace`
 *   L329 `class WenkuArtBuilder`（图元工厂 + 变换栈）                   → `WenkuArtBuilder`
 *   L513 `foldDrawing(pose, gesture)`（89 族符号出图入口）              → `foldDrawing(input)`
 *
 * 断言的三个硬约束（Kotlin 里写死、抄错就整张图错位）：
 *   ① `WenkuMat.times(other)` 是 **this ∘ other**：先 other 再 this，`e/f` 要跟着线性项走；
 *   ② `rotate(angle)` 是 `(cos, sin, -sin, cos)`（**b = +sin、c = -sin**，不是教科书里的 -sin/+sin）；
 *   ③ `WenkuTrace` 在 `m/l/q/c` 写入时就套矩阵（不是出图时再变换），所以 `path` 已经是屏幕坐标。
 */
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { WenkuArtBuilder, foldDrawing, type WenkuIconPose, type WenkuIconStroke } from '@core/wenku/iconArt';
import { WenkuMat, WenkuTrace } from '@core/wenku/iconMotion';

import { androidReference } from '../helpers/androidReference';

const KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/wenku/WenkuIconArt.kt'),
  'utf8',
);

describe('WenkuIconArt.kt L140-152：两个 data class 的字段', () => {
  it('WenkuIconPose 三字段，variant / active 默认 0f', () => {
    expect(KT).toContain('data class WenkuIconPose(');
    expect(KT).toContain('    val symbol: WenkuSymbol,');
    expect(KT).toContain('    val variant: Float = 0f,');
    expect(KT).toContain('    val active: Float = 0f,');
    const pose: WenkuIconPose = { symbol: 'Book', variant: 0, active: 0 };
    expect(Object.keys(pose)).toEqual(['symbol', 'variant', 'active']);
  });

  it('WenkuIconStroke 四字段：path / fill / opacity / width', () => {
    expect(KT).toContain('data class WenkuIconStroke(');
    expect(KT).toContain('    val path: Path,');
    expect(KT).toContain('    val fill: Boolean,');
    expect(KT).toContain('    val opacity: Float,');
    expect(KT).toContain('    val width: Float,');
    const stroke: WenkuIconStroke = { path: 'M0 0', fill: false, opacity: 1, width: 0.9 };
    expect(Object.keys(stroke)).toEqual(['path', 'fill', 'opacity', 'width']);
    // iOS 侧 path 是 SVG `d` 字符串（Kotlin 是 Compose Path）—— 类型必须是 string
    expect(typeof stroke.path).toBe('string');
  });
});

describe('WenkuIconArt.kt L248-280：WenkuMat 的仿射运算', () => {
  it('Kotlin 六个字段与默认值（单位矩阵）', () => {
    expect(KT).toContain('private class WenkuMat(');
    expect(KT).toContain('    val a: Float = 1f,');
    expect(KT).toContain('    val b: Float = 0f,');
    expect(KT).toContain('    val c: Float = 0f,');
    expect(KT).toContain('    val d: Float = 1f,');
    expect(KT).toContain('    val e: Float = 0f,');
    expect(KT).toContain('    val f: Float = 0f,');
    const identity = new WenkuMat();
    expect([identity.a, identity.b, identity.c, identity.d, identity.e, identity.f]).toEqual([
      1, 0, 0, 1, 0, 0,
    ]);
  });

  it('x / y 的求值式逐字', () => {
    expect(KT).toContain('    fun x(x: Float, y: Float): Float = a * x + c * y + e');
    expect(KT).toContain('    fun y(x: Float, y: Float): Float = b * x + d * y + f');
    const m = WenkuMat.translate(3, 5);
    expect(m.x(1, 1)).toBe(4);
    expect(m.y(1, 1)).toBe(6);
  });

  it('times 是 this ∘ other（先 other 后 this），六个分量式逐字', () => {
    expect(KT).toContain('    fun times(other: WenkuMat): WenkuMat = WenkuMat(');
    expect(KT).toContain('        a = a * other.a + c * other.b,');
    expect(KT).toContain('        b = b * other.a + d * other.b,');
    expect(KT).toContain('        c = a * other.c + c * other.d,');
    expect(KT).toContain('        d = b * other.c + d * other.d,');
    expect(KT).toContain('        e = a * other.e + c * other.f + e,');
    expect(KT).toContain('        f = b * other.e + d * other.f + f,');

    // 先平移 (3,5) 再缩放 2 倍 ⇒ 结果把原点搬到 (6,10)
    const scaleAfterTranslate = WenkuMat.scale(2).times(WenkuMat.translate(3, 5));
    expect(scaleAfterTranslate.x(0, 0)).toBe(6);
    expect(scaleAfterTranslate.y(0, 0)).toBe(10);
    // 顺序反过来（先缩放再平移）⇒ 原点只在 (3,5)
    const translateAfterScale = WenkuMat.translate(3, 5).times(WenkuMat.scale(2));
    expect(translateAfterScale.x(0, 0)).toBe(3);
    expect(translateAfterScale.y(0, 0)).toBe(5);
  });

  it('rotate 的符号约定：b = +sin、c = -sin（与 Kotlin 一致）', () => {
    expect(KT).toContain('            val cosA = cos(angle)');
    expect(KT).toContain('            val sinA = sin(angle)');
    expect(KT).toContain('            return WenkuMat(a = cosA, b = sinA, c = -sinA, d = cosA)');
    const quarter = WenkuMat.rotate(Math.PI / 2);
    expect(quarter.a).toBeCloseTo(0, 10);
    expect(quarter.b).toBeCloseTo(1, 10);
    expect(quarter.c).toBeCloseTo(-1, 10);
    expect(quarter.d).toBeCloseTo(0, 10);
    // 顺时针 90°（在屏幕坐标里 (1,0) → (0,1)）
    expect(quarter.x(1, 0)).toBeCloseTo(0, 10);
    expect(quarter.y(1, 0)).toBeCloseTo(1, 10);
  });

  it('translate / scale 只动各自的项', () => {
    expect(KT).toContain('        fun translate(tx: Float, ty: Float): WenkuMat = WenkuMat(e = tx, f = ty)');
    expect(KT).toContain('        fun scale(s: Float): WenkuMat = WenkuMat(a = s, d = s)');
    const t = WenkuMat.translate(-7, 2);
    expect([t.a, t.b, t.c, t.d, t.e, t.f]).toEqual([1, 0, 0, 1, -7, 2]);
    const s = WenkuMat.scale(3);
    expect([s.a, s.b, s.c, s.d, s.e, s.f]).toEqual([3, 0, 0, 3, 0, 0]);
  });
});

describe('WenkuIconArt.kt L285-300：WenkuTrace 写入即套矩阵', () => {
  it('Kotlin：四个写入方法都先过 matrix.x / matrix.y', () => {
    expect(KT).toContain('private class WenkuTrace(private val matrix: WenkuMat) {');
    expect(KT).toContain('        path.moveTo(matrix.x(x, y), matrix.y(x, y))');
    expect(KT).toContain('        path.lineTo(matrix.x(x, y), matrix.y(x, y))');
    expect(KT).toContain('            matrix.x(x1, y1),');
    expect(KT).toContain('            matrix.x(x2, y2),');
    expect(KT).toContain('    fun z(): WenkuTrace {');
    expect(KT).toContain('        path.close()');
  });

  it('平移矩阵下的路径点已经是屏幕坐标', () => {
    const trace = new WenkuTrace(WenkuMat.translate(10, 20));
    const d = trace.m(1, 2).l(3, 4).toPathData();
    expect(d).toContain('M11 22');
    expect(d).toContain('L13 24');
    // 链式调用返回自身（Kotlin 的 `return this`）
    expect(trace.l(0, 0)).toBe(trace);
  });

  it('z() 追加闭合指令且同样返回自身（Kotlin `path.close()`）', () => {
    const trace = new WenkuTrace(new WenkuMat());
    expect(trace.z()).toBe(trace);
    expect(trace.toPathData()).toBe('Z');
  });
});

describe('WenkuIconArt.kt L329-...：WenkuArtBuilder 是变换栈 + 图元收集器', () => {
  it('Kotlin：strokes / matrix 两个状态与 transform 入口', () => {
    expect(KT).toContain('private class WenkuArtBuilder {');
    expect(KT).toContain('    val strokes = ArrayList<WenkuIconStroke>()');
    expect(KT).toContain('    private var matrix = WenkuMat()');
    expect(KT).toContain('    fun rotate(angle: Float, draw: WenkuArtBuilder.() -> Unit) = transform(angle = angle, draw = draw)');
    expect(KT).toContain('    fun move(x: Float, y: Float, draw: WenkuArtBuilder.() -> Unit) = transform(x = x, y = y, draw = draw)');
  });

  it('translate / rotate / scale 都返回 this（可链式）', () => {
    const builder = new WenkuArtBuilder();
    expect(builder.translate(1, 2)).toBe(builder);
    expect(builder.rotate(0.5)).toBe(builder);
    expect(builder.scale(2)).toBe(builder);
  });

  it('图元写入后 strokes 是有内容的只读视图（几何已落屏）', () => {
    const builder = new WenkuArtBuilder();
    const strokes = builder.moveTo(0, 0).lineTo(10, 0).stroke(1).build();
    expect(strokes).toHaveLength(1);
    expect(strokes[0]?.path).toBe('M0 0 L10 0');
    // `.build()` 幂等：已收束的路径不会再产出第二条
    expect(builder.build()).toHaveLength(1);
  });
});

describe('WenkuIconArt.kt L513+：foldDrawing 的入口约束', () => {
  it('Kotlin 读取 pose 的 active / variant，并把 gesture 三段拆成 p/q/r', () => {
    expect(KT).toContain('private fun foldDrawing(pose: WenkuIconPose, gesture: WenkuIconGesture): List<WenkuIconStroke> {');
    expect(KT).toContain('    val a = WenkuArtBuilder()');
    expect(KT).toContain('    val p = gesture.lead');
    expect(KT).toContain('    val q = gesture.follow');
    expect(KT).toContain('    val r = gesture.trail');
    expect(KT).toContain('    val active = pose.active.coerceIn(0f, 1f)');
    expect(KT).toContain('    val v = pose.variant');
  });

  it('iOS 侧同一入口：空描边表返回空数组，非空时逐条产出四字段', () => {
    const pose: WenkuIconPose = { symbol: 'NoSuchSymbol', variant: 0, active: 0 };
    expect(foldDrawing({ pose, art: {} })).toEqual([]);

    const out = foldDrawing({
      pose: { symbol: 'Book', variant: 0, active: 0 },
      art: { Book: [{ path: 'M0 0L10 0', fill: false, width: 0.9 }] },
    });
    expect(out).toHaveLength(1);
    expect(Object.keys(out[0] as WenkuIconStroke).sort()).toEqual(['fill', 'opacity', 'path', 'width']);
    // variant = 0 且无位移 ⇒ 路径字符串原样（矩阵是单位阵）
    expect(out[0]?.path).toBe('M0 0L10 0');
    // Kotlin 的 `opacity` 不在 art 表里（由 `stroke()` 收束时给），表缺省时按 1
    expect(out[0]?.opacity).toBe(1);
    expect(out[0]?.width).toBe(0.9);
  });

  it('active 被夹到 0..1（Kotlin `coerceIn(0f, 1f)`）；越界不改变描边条数', () => {
    const art = { Book: [{ path: 'M0 0', fill: false, width: 1 }] };
    const base = foldDrawing({ pose: { symbol: 'Book', variant: 0, active: 0 }, art });
    const over = foldDrawing({ pose: { symbol: 'Book', variant: 0, active: 9 }, art });
    expect(over).toHaveLength(base.length);
  });
});
