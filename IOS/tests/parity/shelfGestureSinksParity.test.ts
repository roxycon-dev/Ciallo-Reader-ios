// @vitest-environment jsdom
/**
 * shelfGestureSinksParity.test.ts —— `ui/shelf/ShelfMultiSelect.kt` 里两个**真实导出**的 sink。
 *
 * 声明 → iOS
 * ──────────
 *   L490 `class ShelfGestureSink`（六个可变 lambda 槽） → `ShelfSelectionHost.tsx` 的
 *        同名 class（从 `ShelfSelectionState.ts` 的实现 re-export，L1867）
 *   L499 `class DropSink { var onDrop; fun emit(...) }`  → `ShelfSelectionState.ts:246`
 *
 * 为什么值得钉：Modifier 内的 `pointerInput` 不是可组合作用域，`onTap` / `hostOffset`
 * 这些 lambda 只能在**组合时**带进手势协程。Kotlin 用稳定对象 + 每次重组重新赋值
 * 来绕过「协程捕获第一次组合的闭包」；Web 侧同样是「每个字段都是可替换的 lambda」。
 * 抄错的两种形式：
 *   ① 把字段做成构造参数（换分类后 onTap 指向旧书单 → 点了没反应）；
 *   ② `emit` 直接抛错或不过滤 null（落在无效区域时不该有落点动画）。
 */
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { DropSink, offset } from '@ui/components/shelf/ShelfSelectionState';
import { ShelfGestureSink } from '@ui/components/shelf/ShelfSelectionHost';

import { androidReference } from '../helpers/androidReference';

const KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/shelf/ShelfMultiSelect.kt'),
  'utf8',
);

describe('ShelfMultiSelect.kt L490-497：ShelfGestureSink 的六个槽', () => {
  it('Kotlin 逐字：五个 lambda + onTap，全部有默认值', () => {
    expect(KT).toContain('class ShelfGestureSink {');
    expect(KT).toContain('    var hostOffset: () -> Offset = { Offset.Zero }');
    expect(KT).toContain('    var hostTop: () -> Float = { 0f }');
    expect(KT).toContain('    var hostBottom: () -> Float = { 0f }');
    expect(KT).toContain('    var enabled: () -> Boolean = { true }');
    expect(KT).toContain('    var haptic: (HapticKind) -> Unit = {}');
    expect(KT).toContain('    var onTap: (String) -> Unit = {}');
  });

  it('iOS 六个字段同顺序、同默认值（offset(0,0) / 0 / 0 / true / noop / noop）', () => {
    const sink = new ShelfGestureSink();
    expect(Object.keys(sink)).toEqual([
      'hostOffset',
      'hostTop',
      'hostBottom',
      'enabled',
      'haptic',
      'onTap',
    ]);
    expect(sink.hostOffset()).toEqual(offset(0, 0));
    expect(sink.hostTop()).toBe(0);
    expect(sink.hostBottom()).toBe(0);
    expect(sink.enabled()).toBe(true);
    expect(sink.haptic('SELECTION')).toBeUndefined();
    expect(sink.onTap('k')).toBeUndefined();
  });

  it('字段可整体替换（每帧重赋值的用法）', () => {
    const sink = new ShelfGestureSink();
    const tapped: string[] = [];
    sink.onTap = (key) => tapped.push(key);
    sink.hostTop = () => 12;
    sink.enabled = () => false;
    sink.onTap('book-7');
    expect(tapped).toEqual(['book-7']);
    expect(sink.hostTop()).toBe(12);
    expect(sink.enabled()).toBe(false);
  });

  it('R8 那条 KDoc 里的「换成新书单后仍能点开」语义：替换 onTap 立即生效', () => {
    expect(KT).toContain('和 [DropSink] 一个套路：Modifier 内不是可组合作用域，靠这个稳定对象带进去。');
    const sink = new ShelfGestureSink();
    const first: string[] = [];
    sink.onTap = (key) => first.push(`old:${key}`);
    sink.onTap('a');
    const second: string[] = [];
    sink.onTap = (key) => second.push(`new:${key}`);
    sink.onTap('b');
    expect(first).toEqual(['old:a']);
    expect(second).toEqual(['new:b']);
  });
});

describe('ShelfMultiSelect.kt L499-509：DropSink 的单回调', () => {
  it('Kotlin 逐字：onDrop 可空 + emit 判空后转发三个参数', () => {
    expect(KT).toContain('class DropSink {');
    expect(KT).toContain('    internal var onDrop: ((String?, List<String>, Offset) -> Unit)? = null');
    expect(KT).toContain('    internal fun emit(target: String?, items: List<String>, release: Offset) {');
    expect(KT).toContain('        onDrop?.invoke(target, items, release)');
  });

  it('未挂 onDrop 时 emit 是空操作（不抛错）', () => {
    const sink = new DropSink();
    expect(sink.onDrop).toBeNull();
    expect(() => {
      sink.emit(null, ['a'], offset(1, 2));
    }).not.toThrow();
  });

  it('emit 原样转发 (target, items, release)；target = null 表示落在无效区域', () => {
    const sink = new DropSink();
    const calls: Array<{ target: string | null; items: string[]; release: unknown }> = [];
    sink.onDrop = (target, items, release) => calls.push({ target, items, release });
    sink.emit('drop::favorite', ['k1', 'k2'], offset(3, 4));
    expect(calls).toEqual([{ target: 'drop::favorite', items: ['k1', 'k2'], release: offset(3, 4) }]);
    // 无效落点也要回调（调用方据此回弹），不是静默丢弃
    sink.emit(null, [], offset(0, 0));
    expect(calls).toHaveLength(2);
    expect(calls[1]?.target).toBeNull();
  });

  it('onDrop 换成 null 后不再触发（Kotlin `onDrop?.invoke` 的 ?.）', () => {
    const sink = new DropSink();
    let count = 0;
    sink.onDrop = () => {
      count += 1;
    };
    sink.emit('t', [], offset(0, 0));
    sink.onDrop = null;
    sink.emit('t', [], offset(0, 0));
    expect(count).toBe(1);
  });
});
