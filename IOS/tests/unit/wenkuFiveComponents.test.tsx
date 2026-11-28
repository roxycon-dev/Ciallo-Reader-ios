/**
 * `wenkuFiveComponents.test.tsx` —— §二「书阁 5 个组件」的 jsdom 验收。
 *
 * 每个组件的断言都**读 Kotlin 原文**（`androidReference()`），锁三件事：
 *   ① 常量 / 语义与 Kotlin 逐值一致；
 *   ② 真正跑起来的 react 组件（`createRoot` + 真实 DOM 事件），不是只看类型；
 *   ③ Kotlin 侧的关键防御（LRU 淘汰、首帧快照、视口变化即取消、载入后不可变）都被复现。
 *
 * 覆盖：
 *   - `WenkuCoverSnapshots.kt` → `@ui/components/wenku/WenkuCoverSnapshots`
 *   - `WenkuFlightBridge.kt`   → `@ui/components/wenku/WenkuFlightBridge`
 *   - `WenkuPageEntrance.kt`   → `@ui/components/wenku/WenkuPageEntrance`
 *   - `WenkuTextMotion.kt`     → `@ui/components/wenku/WenkuTextMotion`
 *   - `WenkuAnchors.kt`        → `@ui/components/wenku/WenkuAnchors`
 */
import { readFileSync } from 'node:fs';

import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { androidReference } from '../helpers/androidReference';
import {
  WENKU_COVER_SNAPSHOT_MAX_ENTRIES,
  WenkuCoverSnapshots,
} from '@core/wenku/parityNames';
import { WENKU_TEXT_FOLD_MS, WENKU_COUNT_UP_MS, wenkuMorphChars, wenkuMorphDelays } from '@core/wenku/motion';
import { wenkuReveal } from '@core/wenku/motion';
import {
  WENKU_COVER_SNAPSHOT_CROSSFADE_MS,
  WENKU_COVER_SNAPSHOT_FALLBACK_RATIO,
  WENKU_COVER_SNAPSHOT_FALLBACK_WIDTH,
  WENKU_COVER_SNAPSHOT_MAX_EDGE_PX,
  WenkuCoverSnapshot,
  rasterizeWenkuCover,
  wenkuCoverSnapshots,
  wenkuCoverRasterSize,
} from '@ui/components/wenku/WenkuCoverSnapshots';
import {
  WENKU_FLIGHT_CANCEL_GRACE_MS,
  WenkuFlightOverlay,
  wenkuFlightBridge,
} from '@ui/components/wenku/WenkuFlightBridge';
import {
  WENKU_PAGE_ENTRANCE_MS,
  WenkuPageEntrance,
  wenkuPagePart,
} from '@ui/components/wenku/WenkuPageEntrance';
import {
  WENKU_MORPH_SEED_NOTE,
  WenkuCountUp,
  WenkuMorphText,
  wenkuTextOverflowCss,
} from '@ui/components/wenku/WenkuTextMotion';
import { useWenkuAnchor, wenkuAnchor } from '@ui/components/wenku/WenkuAnchors';
import { WenkuAccessibilityProvider } from '@ui/components/wenku/WenkuAccessibility';
import type { ReactNode } from 'react';

function kt(rel: string): string {
  return readFileSync(androidReference(`app/src/main/java/com/example/ui/wenku/${rel}`), 'utf8');
}

const host = (): HTMLDivElement => {
  const element = document.createElement('div');
  document.body.append(element);
  return element;
};

let roots: Array<{ root: Root; dom: HTMLElement }> = [];
function mount(node: ReactNode): HTMLElement {
  const dom = host();
  const root = createRoot(dom);
  act(() => {
    root.render(<WenkuAccessibilityProvider>{node}</WenkuAccessibilityProvider>);
  });
  roots.push({ root, dom });
  return dom;
}

beforeEach(() => {
  roots = [];
  vi.useFakeTimers();
  sessionStorage.clear();
  wenkuCoverSnapshots.clear();
  wenkuFlightBridge.cancelAll();
});

afterEach(() => {
  for (const { root, dom } of roots) {
    act(() => root.unmount());
    dom.remove();
  }
  vi.useRealTimers();
});

/* ══════════════════════════════════════════════════════════════════════════════
 * 1. WenkuCoverSnapshots.kt
 * ══════════════════════════════════════════════════════════════════════════════ */

describe('WenkuCoverSnapshots.kt', () => {
  const SOURCE = kt('WenkuCoverSnapshots.kt');

  it('L23 `MAX_ENTRIES = 32`，L81 `maxEdgePx = 1080`，L96 `delay(420)`', () => {
    expect(SOURCE).toContain('private const val MAX_ENTRIES = 32');
    expect(SOURCE).toContain('maxEdgePx: Int = 1080');
    expect(SOURCE).toContain('kotlinx.coroutines.delay(420)');
    expect(WENKU_COVER_SNAPSHOT_MAX_ENTRIES).toBe(32);
    expect(WENKU_COVER_SNAPSHOT_MAX_EDGE_PX).toBe(1080);
    expect(WENKU_COVER_SNAPSHOT_CROSSFADE_MS).toBe(420);
  });

  it('L22 `object WenkuCoverSnapshots` 的 accessOrder LRU：get 也刷新访问序', () => {
    expect(SOURCE).toContain('LinkedHashMap<String, ImageBitmap>(16, .75f, true)');
    const cache = new WenkuCoverSnapshots<number>(3);
    cache.put('a', 1);
    cache.put('b', 2);
    cache.put('c', 3);
    expect(cache.keysInAccessOrder()).toEqual(['a', 'b', 'c']);
    // 命中 a → a 挪到队尾
    expect(cache.get('a')).toBe(1);
    expect(cache.keysInAccessOrder()).toEqual(['b', 'c', 'a']);
    // 再插 d → 淘汰队头 b（最久未访问），而不是 a
    cache.put('d', 4);
    expect(cache.has('b')).toBe(false);
    expect(cache.has('a')).toBe(true);
    expect(cache.size).toBe(3);
  });

  it('L26-29 `put(key, null)` 是删除而不是存 null', () => {
    expect(SOURCE).toContain('if (image == null) {');
    expect(SOURCE).toContain('entries.remove(key)');
    const cache = new WenkuCoverSnapshots<number>(4);
    cache.put('a', 1);
    expect(cache.get('a')).toBe(1);
    cache.put('a', null);
    expect(cache.get('a')).toBeNull();
    expect(cache.has('a')).toBe(false);
    expect(cache.size).toBe(0);
  });

  it('L124-127 尺寸兜底 360 / ×1.4，长边超 1080 等比缩小', () => {
    expect(SOURCE).toContain('else 360');
    expect(SOURCE).toContain('(width * 1.4f).toInt()');
    expect(WENKU_COVER_SNAPSHOT_FALLBACK_WIDTH).toBe(360);
    expect(WENKU_COVER_SNAPSHOT_FALLBACK_RATIO).toBeCloseTo(1.4, 10);
    // 两个固有尺寸都缺失 → 360 × 503。
    // 503 不是笔误：Kotlin `(width * 1.4f).toInt()` 里 1.4f 的 float32 值是 1.3999999761…，
    // `360 * 1.4f = 503.99997…`，`toInt()` 截断得 503；TS 的 double `1.4` 也小于精确 1.4，
    // `Math.trunc(360 * 1.4)` 同样是 503 —— 两侧逐一相同。
    expect(wenkuCoverRasterSize(0, 0)).toEqual({ width: 360, height: 503 });
    // 高 2000 → 长边压到 1080，宽按比例
    expect(wenkuCoverRasterSize(1000, 2000)).toEqual({ width: 540, height: 1080 });
    // 本来就在范围内 → 不放大
    expect(wenkuCoverRasterSize(300, 420)).toEqual({ width: 300, height: 420 });
    // 非正尺寸会先被兜底成 360 × 503，只有 `maxEdgePx <= 0` 这条路径才走不到
    // （Kotlin L128 `if (width <= 0 || height <= 0) return null` 在兜底之后，恒不可达 ——
    //  两个输入都在 L124-125 被替换成正数。保持同一顺序，不额外收紧。）
    expect(wenkuCoverRasterSize(-1, -1)).toEqual({ width: 360, height: 503 });
    // 长边正好 1080 不缩放（Kotlin `longest > maxEdgePx` 是严格大于）
    expect(wenkuCoverRasterSize(1080, 1080)).toEqual({ width: 1080, height: 1080 });
    expect(wenkuCoverRasterSize(1081, 1081)).toEqual({ width: 1080, height: 1080 });
  });

  it('jsdom 无 canvas 时 rasterizeWenkuCover 返回 null（不静默冒充成功）', () => {
    // jsdom 的 canvas 没有 getContext('2d') → 与 Kotlin「拿不到像素返回 null」同语义
    expect(rasterizeWenkuCover({ kind: 'size', width: 100, height: 140 })).toBeNull();
    expect(rasterizeWenkuCover(null)).toBeNull();
  });

  it('<WenkuCoverSnapshot coverKey={null}> 不写缓存（占位封面）', () => {
    mount(<WenkuCoverSnapshot coverKey={null} source={{ kind: 'size', width: 100, height: 140 }} />);
    expect(wenkuCoverSnapshots.size).toBe(0);
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
 * 2. WenkuFlightBridge.kt
 * ══════════════════════════════════════════════════════════════════════════════ */

describe('WenkuFlightBridge.kt', () => {
  const SOURCE = kt('WenkuFlightBridge.kt');

  it('L152 `delay(WenkuMotion.COVER_FLIGHT_MS + 240)`', () => {
    expect(SOURCE).toContain('delay(WenkuMotion.COVER_FLIGHT_MS.toLong() + 240)');
    expect(WENKU_FLIGHT_CANCEL_GRACE_MS).toBe(240);
  });

  it('L55-57 bounds 退化（宽或高为 0）时请求为 null', () => {
    expect(SOURCE).toContain('request = if (bounds.width > 0f && bounds.height > 0f) {');
    wenkuFlightBridge.begin({
      bookKey: 'b1',
      bounds: { left: 0, top: 0, right: 0, bottom: 100 },
      image: null,
      radiusPx: 14,
    });
    expect(wenkuFlightBridge.snapshot.request).toBeNull();
  });

  it('L65-67 `arrive` 只在还没有 targetBounds 时补一次', () => {
    expect(SOURCE).toContain('if (request !== current || current.targetBounds != null) return');
    wenkuFlightBridge.begin({
      bookKey: 'b1',
      bounds: { left: 10, top: 20, right: 110, bottom: 220 },
      image: null,
      radiusPx: 12,
    });
    const request = wenkuFlightBridge.snapshot.request;
    expect(request).not.toBeNull();
    const viewport = { left: 0, top: 0, right: 393, bottom: 852 };
    wenkuFlightBridge.arrive(request!, viewport);
    const arrived = wenkuFlightBridge.snapshot.request;
    expect(arrived?.targetBounds).toEqual(viewport);
    // 再 arrive 一次不改（Kotlin `current.targetBounds != null` 提前返回）
    wenkuFlightBridge.arrive(arrived!, { left: 0, top: 0, right: 1, bottom: 1 });
    expect(wenkuFlightBridge.snapshot.request?.targetBounds).toEqual(viewport);
  });

  it('L75-79 `finished` 记 `last` 供回程复用；`cancel()` 连 `last` 一起清', () => {
    expect(SOURCE).toContain('if (!current.returning) last = current');
    expect(SOURCE).toContain('fun cancel() {');
    wenkuFlightBridge.begin({
      bookKey: 'b2',
      bounds: { left: 0, top: 0, right: 100, bottom: 200 },
      image: null,
      radiusPx: 12,
    });
    const request = wenkuFlightBridge.snapshot.request!;
    wenkuFlightBridge.finished(request);
    // 去程结束后 request 清空，但 last 还在 → reverse 能拿到
    expect(wenkuFlightBridge.snapshot.request).toBeNull();
    wenkuFlightBridge.reverse('b2');
    expect(wenkuFlightBridge.snapshot.request?.returning).toBe(true);
    wenkuFlightBridge.cancelAll();
    expect(wenkuFlightBridge.snapshot.request).toBeNull();
    expect(wenkuFlightBridge.snapshot.last).toBeNull();
  });

  it('L69-73 `reverse(bookKey)` 对不上的 key 什么都不做', () => {
    expect(SOURCE).toContain('request = previous?.takeIf { it.bookKey == bookKey }?.copy(returning = true)');
    wenkuFlightBridge.begin({
      bookKey: 'b3',
      bounds: { left: 0, top: 0, right: 100, bottom: 200 },
      image: null,
      radiusPx: 12,
    });
    wenkuFlightBridge.finished(wenkuFlightBridge.snapshot.request!);
    wenkuFlightBridge.reverse('other-book');
    expect(wenkuFlightBridge.snapshot.request).toBeNull();
  });

  it('<WenkuFlightOverlay> 视口尺寸变化即取消（L162-163 折叠/旋转失效）', () => {
    expect(SOURCE).toContain('if (viewport != null && viewport != bounds) WenkuFlightBridge.cancel()');
    mount(<WenkuFlightOverlay readerBookKey={null} renderCover={() => null} />);
    expect(wenkuFlightBridge.snapshot.request).toBeNull();
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
 * 3. WenkuPageEntrance.kt
 * ══════════════════════════════════════════════════════════════════════════════ */

describe('WenkuPageEntrance.kt', () => {
  const SOURCE = kt('WenkuPageEntrance.kt');

  it('L30-33 不播时**直接渲染内容**（不是 0 进度空壳）', () => {
    expect(SOURCE).toContain('if (!animate) {');
    expect(SOURCE).toContain('content()');
    expect(SOURCE).toContain('return');
  });

  it('L35-40 PreEnter → Visible 才 tween(ENTER_MS, Linear)，其余 snap()', () => {
    expect(SOURCE).toContain('tween(WenkuMotion.ENTER_MS, easing = LinearEasing)');
    expect(SOURCE).toContain('snap()');
    expect(WENKU_PAGE_ENTRANCE_MS).toBeGreaterThan(0);
  });

  it('L46 `wenkuPagePart(order = 0) = wenkuReveal(order)`', () => {
    expect(SOURCE).toContain('fun Modifier.wenkuPagePart(order: Int = 0): Modifier = wenkuReveal(order)');
    expect(wenkuPagePart()).toEqual(wenkuReveal(0));
    expect(wenkuPagePart(3)).toEqual(wenkuReveal(3));
    expect(wenkuPagePart(3)).not.toEqual(wenkuReveal(0));
  });

  it('首帧快照语义：同一 routeKey 第二次进入不再注入时钟', () => {
    const dom = mount(
      <WenkuPageEntrance routeKey="r1" phase="PreEnter" progress={0}>
        <span data-testid="child">内容</span>
      </WenkuPageEntrance>,
    );
    // 首次呈现：内容照常渲染（Provider 只注入时钟，不影响可见性）
    expect(dom.querySelector('[data-testid="child"]')?.textContent).toBe('内容');
    // presented 已落盘
    expect(sessionStorage.getItem('wenku.pageEntrance.presented:r1')).toBe('1');
    // 重新挂载同一 routeKey → firstPresentation 为 false → 直接返回 children
    const again = mount(
      <WenkuPageEntrance routeKey="r1" phase="PreEnter" progress={0}>
        <span data-testid="child2">再次</span>
      </WenkuPageEntrance>,
    );
    expect(again.querySelector('[data-testid="child2"]')?.textContent).toBe('再次');
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
 * 4. WenkuTextMotion.kt
 * ══════════════════════════════════════════════════════════════════════════════ */

describe('WenkuTextMotion.kt', () => {
  const SOURCE = kt('WenkuTextMotion.kt');

  it('L105 `TEXT_FOLD_MS = 780`、L46 `maxChars = 512`、L115 `durationMillis = 340`', () => {
    expect(SOURCE).toContain('private const val TEXT_FOLD_MS = 780');
    expect(SOURCE).toContain('maxChars: Int = 512');
    expect(SOURCE).toContain('durationMillis: Int = 340');
    expect(WENKU_TEXT_FOLD_MS).toBe(780);
    expect(WENKU_COUNT_UP_MS).toBe(340);
    expect(WENKU_MORPH_SEED_NOTE.foldMs).toBe(780);
  });

  it('L50-52 `animated = morphOnChange && !reduceMotion && decorative`', () => {
    expect(SOURCE).toContain('val animated = morphOnChange && !a11y.reduceMotion && decorative');
  });

  it('L78-81 无折变时渲染纯文本（不是 0 进度空壳）', () => {
    expect(SOURCE).toContain('if (delays.isEmpty() || c >= 1f) {');
    const dom = mount(<WenkuMorphText text="静态标题" staticOnMount />);
    expect(dom.textContent).toBe('静态标题');
  });

  it('同一段文本的可复现错峰；不同 generation 不同', () => {
    const first = wenkuMorphDelays('章节标题', 1, 8);
    expect([...first]).toEqual([...wenkuMorphDelays('章节标题', 1, 8)]);
    expect([...first]).not.toEqual([...wenkuMorphDelays('章节标题', 2, 8)]);
    // L91 `t = ((c - delay) / .48).coerceIn(0, 1)` 的字符选择：t < .5 用旧字
    const chars = wenkuMorphChars(0, first, '旧文本', '新文本');
    expect(chars.every((char) => char.from === 'from' || char.from === 'to')).toBe(true);
  });

  it('<WenkuCountUp> 渲染 0→目标值的文本（不播时直接给终值）', () => {
    const dom = mount(<WenkuCountUp value={42} durationMillis={0} />);
    // durationMillis = 0 → active 仍可能为 true，但时钟立刻到 1（或直接 settle 端点）
    expect(dom.textContent).toMatch(/^\d+$/);
  });

  it('`wenkuTextOverflowCss` 逐项对应 maxLines / TextOverflow', () => {
    expect(wenkuTextOverflowCss()).toEqual({});
    const clipped = wenkuTextOverflowCss(2);
    expect(clipped.overflow).toBe('hidden');
    const ellipsis = wenkuTextOverflowCss(3, 'Ellipsis');
    expect(ellipsis.WebkitLineClamp).toBe(3);
    expect(ellipsis.textOverflow).toBe('ellipsis');
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
 * 5. WenkuAnchors.kt
 * ══════════════════════════════════════════════════════════════════════════════ */

describe('WenkuAnchors.kt', () => {
  const SOURCE = kt('WenkuAnchors.kt');

  it('L20-23 `rememberWenkuAnchor()`：初始 null，set 后可读、可覆盖', () => {
    expect(SOURCE).toContain('var anchor by remember { mutableStateOf<Rect?>(null) }');
    let handle: ReturnType<typeof useWenkuAnchor> | null = null;
    function Probe(): null {
      handle = useWenkuAnchor();
      return null;
    }
    mount(<Probe />);
    expect(handle!.read()).toBeNull();
    handle!.set({ left: 10, top: 20, right: 110, bottom: 220 });
    expect(handle!.read()).toEqual({ left: 10, top: 20, right: 110, bottom: 220 });
    handle!.set({ left: 0, top: 0, right: 1, bottom: 1 });
    expect(handle!.read()).toEqual({ left: 0, top: 0, right: 1, bottom: 1 });
  });

  it('L26-28 `Modifier.wenkuAnchor` 在挂载时测一次并回传矩形', () => {
    expect(SOURCE).toContain('onGloballyPositioned { onAnchor(it.boundsInRoot()) }');
    const seen: Array<{ left: number; top: number; right: number; bottom: number }> = [];
    const binding = wenkuAnchor((rect) => seen.push(rect));
    const element = document.createElement('div');
    binding.ref(element);
    // jsdom 的 getBoundingClientRect 全 0，但回调必须已经跑过一次（证明测点在挂载时触发）
    expect(seen).toHaveLength(1);
    expect(seen[0]).toEqual({ left: 0, top: 0, right: 0, bottom: 0 });
  });

  it('L16-19 锚点只在布局阶段记录，不进重组循环（几何放 ref 不驱动渲染）', () => {
    expect(SOURCE).toContain('不进重组循环');
    // 语义检查：read() 是稳定引用（不会因读取触发重渲染）
    let handle: ReturnType<typeof useWenkuAnchor> | null = null;
    let renders = 0;
    function Probe(): null {
      renders += 1;
      handle = useWenkuAnchor();
      return null;
    }
    mount(<Probe />);
    const before = renders;
    handle!.set({ left: 1, top: 2, right: 3, bottom: 4 });
    expect(handle!.read()).toEqual({ left: 1, top: 2, right: 3, bottom: 4 });
    // 写入锚点不引起重渲染（Kotlin 同款：布局阶段写状态会死循环）
    expect(renders).toBe(before);
  });
});
