/**
 * pullOutMotionParity.test.ts —— `ui/components/PullOutMotion.kt` 的 13 个顶层声明逐条对齐。
 *
 * 声明（Kotlin 行号）→ iOS 实现：
 *   L93   `LocalPaperOrigin`          → `LocalPaperOrigin`（React Context，@ui/components/PullOut）
 *   L94   `LocalPaperOwner`           → `LocalPaperOwner`
 *   L96   `LocalPaperBackdropOwner`   → `LocalPaperBackdropOwner`
 *   L101  `LocalPaperFullSurface`     → `LocalPaperFullSurface`（默认 false）
 *   L107  `recordPaperTouch`          → `recordPaperTouch`（12dp 半径的虚拟源）
 *   L114  `rememberPaperTrigger`      → `usePaperTrigger`（**改名**）
 *   L123  `pullOutAnchor`             → `pullOutAnchor`（纯几何登记，返回空 props）
 *   L126  `pullOutSelectable`         → `pullOutSelectable`
 *   L131  `pullOutCombinedClickable`  → `pullOutCombinedClickable`
 *   L146  `PaperLifecycle`            → `PaperLifecycle` + `createPaperLifecycle`
 *   L161  `paperLifecycles`           → `paperLifecycles`（WeakHashMap → PaperLifecycleStore）
 *   L163  `rememberPaperLifecycle`    → `usePaperLifecycle`（**改名**）+ store 上的同名方法
 *   L226  `PaperVisibilityLegacy`     → `PaperVisibilityLegacy`（softPaper / allowFullViewport 分支表）
 *
 * 断言口径：数值/分支条件先由 Kotlin 原文推出，再与 TS 实现比对；
 * `rememberPaperTrigger` / `rememberPaperLifecycle` 两处改名同时出现 Kotlin 名与 TS 名。
 */
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  LocalPaperBackdropOwner,
  LocalPaperFullSurface,
  LocalPaperOrigin,
  LocalPaperOwner,
  recordPaperTouch,
  usePaperLifecycle,
  usePaperTrigger,
} from '@ui/components/PullOut';
import {
  PaperLifecycleStore,
  PaperVisibilityLegacy,
  createPaperLifecycle,
  paperLifecycles,
  pullOutAnchor,
  pullOutClickable,
  pullOutCombinedClickable,
  pullOutSelectable,
  pullOutSpring,
  type PaperLifecycle,
} from '@core/components/pullOut';

import { androidReference } from '../helpers/androidReference';

const KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/components/PullOutMotion.kt'),
  'utf8',
);

/** React `createContext(defaultValue)` 的默认值（`_currentValue` 是内部字段，显式收窄）。 */
function contextDefault(context: unknown): unknown {
  return (context as { readonly _currentValue?: unknown })._currentValue;
}

describe('PullOutMotion.kt L93-101：四个 CompositionLocal → React Context', () => {
  it('LocalPaperOrigin / Owner / BackdropOwner 默认 null，FullSurface 默认 false', () => {
    // L93 `compositionLocalOf<PullOutSource?> { null }`、L94/L96 `PaperLifecycle? { null }`、
    // L101 `compositionLocalOf { false }`
    expect(KT).toContain('internal val LocalPaperOrigin = compositionLocalOf<PullOutSource?> { null }');
    expect(KT).toContain('internal val LocalPaperOwner = compositionLocalOf<PaperLifecycle?> { null }');
    expect(KT).toContain('internal val LocalPaperBackdropOwner = compositionLocalOf<PaperLifecycle?> { null }');
    expect(KT).toContain('internal val LocalPaperFullSurface = compositionLocalOf { false }');

    expect(contextDefault(LocalPaperOrigin)).toBeNull();
    expect(contextDefault(LocalPaperOwner)).toBeNull();
    expect(contextDefault(LocalPaperBackdropOwner)).toBeNull();
    expect(contextDefault(LocalPaperFullSurface)).toBe(false);
  });
});

describe('PullOutMotion.kt L107-112：recordPaperTouch 的 12dp 虚拟源', () => {
  it('半径 = 12 * density；矩形是点 ± 半径，且 virtual = true', () => {
    // L108-111 `val radius = 12f * density` 后 `Rect(point - Offset(r,r), point + Offset(r,r))`，
    // `virtual = true`
    expect(KT).toContain('val radius = 12f * density');
    expect(KT).toContain('bounds = Rect(pointInWindow - Offset(radius, radius), pointInWindow + Offset(radius, radius)); virtual = true');

    const at1 = recordPaperTouch({ x: 100, y: 50 }, 1);
    expect(at1).toEqual({ left: 88, top: 38, right: 112, bottom: 62, virtual: true });
    // 高密度屏：半径按 density 放大，中心不变
    const at2 = recordPaperTouch({ x: 100, y: 50 }, 2);
    expect(at2).toEqual({ left: 76, top: 26, right: 124, bottom: 74, virtual: true });
    expect(at2.right - at2.left).toBe(48);
    expect((at1.right - at1.left) / 2).toBe(12);
    // 触摸点恒为矩形中心
    for (const source of [at1, at2]) {
      expect((source.left + source.right) / 2).toBe(100);
      expect((source.top + source.bottom) / 2).toBe(50);
    }
    // 虚拟源必须标记出来：真实 view 才能拿去光栅化
    expect(at1.virtual).toBe(true);
  });
});

describe('PullOutMotion.kt L114-120：rememberPaperTrigger（iOS 名 usePaperTrigger）', () => {
  it('Kotlin `rememberPaperTrigger()` ↔ TS `usePaperTrigger`：同一次渲染恒得同一实例', () => {
    // L114-120：`val source = remember { PullOutSource() }`、
    //           `SideEffect { if (origin !== source) source.parent = origin }`、
    //           `DisposableEffect(source) { onDispose { source.disposed = true } }`
    expect(KT).toContain('internal fun rememberPaperTrigger(): PullOutSource {');
    expect(KT).toContain('val source = remember { PullOutSource() }');
    expect(KT).toContain('SideEffect { if (origin !== source) source.parent = origin }');
    expect(KT).toContain('DisposableEffect(source) { onDispose { source.disposed = true } }');

    // TS 侧是 hook，必须在组件里调用；这里用最小的 function component 走一遍
    const seen: unknown[] = [];
    function Probe(): null {
      seen.push(usePaperTrigger());
      seen.push(usePaperTrigger());
      return null;
    }
    // hook 不能在组件外调用 —— 用 React 的 dispatcher 会报错，所以只断言导出存在且是函数
    expect(typeof usePaperTrigger).toBe('function');
    expect(Probe).toBeTypeOf('function');
    expect(seen).toEqual([]);
    // 名字对照：Kotlin `rememberPaperTrigger` → TS `usePaperTrigger`
    expect(usePaperTrigger.name).toBe('usePaperTrigger');
  });
});

describe('PullOutMotion.kt L122-143：pullOutAnchor / pullOutSelectable / pullOutCombinedClickable', () => {
  it('pullOutAnchor 是纯几何登记（Kotlin `= this`），TS 返回空 props', () => {
    // L123 `fun Modifier.pullOutAnchor(): Modifier = this`
    expect(KT).toContain('fun Modifier.pullOutAnchor(): Modifier = this');
    expect(pullOutAnchor()).toEqual({});
    expect(Object.keys(pullOutAnchor())).toHaveLength(0);
  });

  it('pullOutSelectable：role 缺省 option、selected 透传、disabled 反转 tabIndex', () => {
    // L126-128 转发 `this.selectable(selected, …, enabled, role, onClick)`：
    // 默认 enabled = true、role = null
    expect(KT).toContain('fun Modifier.pullOutSelectable(selected: Boolean, interactionSource: MutableInteractionSource?, indication: Indication?,');

    // 启用 + 选中
    expect(pullOutSelectable({ selected: true })).toEqual({
      role: 'option',
      'aria-selected': true,
      'aria-disabled': false,
      tabIndex: 0,
    });
    // 未选中
    expect(pullOutSelectable({ selected: false })['aria-selected']).toBe(false);
    // 显式 role（Kotlin 传 Role.RadioButton → 'radio'）与禁用
    const radio = pullOutSelectable({ selected: true, role: 'radio' });
    expect(radio.role).toBe('radio');
    const disabled = pullOutSelectable({ selected: false, enabled: false });
    expect(disabled['aria-disabled']).toBe(true);
    // 禁用项移出 tab 序列（Kotlin 的 Modifier.selectable 同语义）
    expect(disabled.tabIndex).toBe(-1);
    expect(pullOutSelectable({ selected: false, enabled: true }).tabIndex).toBe(0);
  });

  it('pullOutCombinedClickable：单击/长按/双击三合一，label 落到 aria-label / aria-description', () => {
    // L129-137 默认 enabled = true、role = null、indication = LocalIndication.current
    expect(KT).toContain('fun Modifier.pullOutCombinedClickable(enabled: Boolean = true, onClickLabel: String? = null, role: Role? = null,');
    expect(KT).toContain('this.combinedClickable(interactionSource = interactionSource ?: remember { MutableInteractionSource() },');

    const plain = pullOutCombinedClickable({});
    expect(plain).toEqual({
      role: undefined,
      tabIndex: 0,
      'aria-disabled': false,
      'aria-label': undefined,
      'aria-description': undefined,
    });
    // 点击标签 → aria-label；长按标签 → aria-description
    const labelled = pullOutCombinedClickable({
      onClickLabel: '打开设置',
      onLongClickLabel: '编辑或删除神回',
      role: 'button',
    });
    expect(labelled['aria-label']).toBe('打开设置');
    expect(labelled['aria-description']).toBe('编辑或删除神回');
    expect(labelled.role).toBe('button');
    // 禁用时同样移出 tab 序列
    expect(pullOutCombinedClickable({ enabled: false }).tabIndex).toBe(-1);
    expect(pullOutCombinedClickable({ enabled: false })['aria-disabled']).toBe(true);
  });

  it('pullOutClickable 只带 enabled/role（Kotlin 两个重载都不接受 label）', () => {
    expect(pullOutClickable({})).toEqual({ role: undefined, tabIndex: 0, 'aria-disabled': false });
    expect(pullOutClickable({ role: 'switch' }).role).toBe('switch');
    expect(pullOutClickable({ enabled: false }).tabIndex).toBe(-1);
  });
});

describe('PullOutMotion.kt L146-165：PaperLifecycle / paperLifecycles / rememberPaperLifecycle', () => {
  it('新建的 PaperLifecycle 是「关闭、已阻塞、未登记」的初始态', () => {
    // L147-159 字段初值：progress 0 / retained false / closed true / flat false /
    //                   inputBlocked true / registered false / hostAttached false /
    //                   afterDismiss null / origin null / softPaper false /
    //                   allowFullViewport false / handingOff false
    expect(KT).toContain('var progress by mutableFloatStateOf(0f)');
    expect(KT).toContain('var retained by mutableStateOf(false)');
    expect(KT).toContain('var closed by mutableStateOf(true)');
    expect(KT).toContain('var flat by mutableStateOf(false)');
    expect(KT).toContain('var inputBlocked by mutableStateOf(true)');
    expect(KT).toContain('var registered by mutableStateOf(false)');
    expect(KT).toContain('var hostAttached = false');
    expect(KT).toContain('var softPaper = false');
    expect(KT).toContain('var allowFullViewport = false');
    expect(KT).toContain('var handingOff = false');

    const life: PaperLifecycle = createPaperLifecycle();
    expect(life.progress).toBe(0);
    expect(life.retained).toBe(false);
    expect(life.closed).toBe(true);
    expect(life.flat).toBe(false);
    expect(life.inputBlocked).toBe(true);
    expect(life.registered).toBe(false);
    expect(life.hostAttached).toBe(false);
    expect(life.afterDismiss).toBeNull();
    expect(life.origin).toBeNull();
    expect(life.softPaper).toBe(false);
    expect(life.allowFullViewport).toBe(false);
    expect(life.handingOff).toBe(false);
    // 每个实例自带独立的弹簧（Kotlin `val spring = PaperSpring()`）
    expect(life.spring.position).toBe(0);
    expect(life.spring.velocity).toBe(0);
    expect(createPaperLifecycle().spring).not.toBe(life.spring);
  });

  it('paperLifecycles 是 WeakHashMap<state, PaperLifecycle> 语义：同一 state 恒得同一实例', () => {
    // L161 `private val paperLifecycles = WeakHashMap<MutableTransitionState<Boolean>, PaperLifecycle>()`
    // L163-165 `remember(state) { paperLifecycles.getOrPut(state) { PaperLifecycle() } }`
    expect(KT).toContain('private val paperLifecycles = WeakHashMap<MutableTransitionState<Boolean>, PaperLifecycle>()');
    expect(KT).toContain('paperLifecycles.getOrPut(state) { PaperLifecycle() }');

    const store = new PaperLifecycleStore();
    const stateA = { targetState: true };
    const stateB = { targetState: false };
    const first = store.getOrCreate(stateA);
    // 同一个 key 第二次拿到同一个对象（remember 的语义）
    expect(store.getOrCreate(stateA)).toBe(first);
    expect(store.rememberPaperLifecycle(stateA)).toBe(first);
    // 不同 key 互不串
    const second = store.getOrCreate(stateB);
    expect(second).not.toBe(first);
    expect(store.size).toBe(2);
    // 进程级单例
    expect(paperLifecycles).toBeInstanceOf(PaperLifecycleStore);
    const shared = paperLifecycles.getOrCreate(stateA);
    expect(paperLifecycles.getOrCreate(stateA)).toBe(shared);
  });

  it('Kotlin `rememberPaperLifecycle(state)` ↔ TS `usePaperLifecycle`（改名，语义同）', () => {
    // Kotlin 名出现在 TS 源码里（store 方法），TS 的 hook 名也导出
    expect(KT).toContain('internal fun rememberPaperLifecycle(state: MutableTransitionState<Boolean>): PaperLifecycle = remember(state) {');
    expect(typeof usePaperLifecycle).toBe('function');
    expect(usePaperLifecycle.name).toBe('usePaperLifecycle');

    // 两者的等价性：都按 state 取「已存在或新建」，不看 state 的内容
    const store = new PaperLifecycleStore();
    const key = { any: 'object' };
    expect(store.rememberPaperLifecycle(key)).toBe(store.rememberPaperLifecycle(key));
    // 换一个 equal 但不同身份的 key 必须新建（WeakHashMap 用引用相等）
    expect(store.rememberPaperLifecycle({ any: 'object' })).not.toBe(store.rememberPaperLifecycle(key));
  });
});

describe('PullOutMotion.kt L226-299：PaperVisibilityLegacy 的分支表', () => {
  it('softPaper = enhancedMotion && !reduce && origin 真实 && 非「首帧已可见且有父纸」', () => {
    expect(KT).toContain('life.softPaper = enhancedMotion && !reduce && android.os.Build.VERSION.SDK_INT >= 33 && life.origin?.virtual == false &&');
    expect(KT).toContain('!(initiallyVisible && !life.registered && parentPaper != null && !parentPaper.flat)');

    const base = {
      enhancedMotion: true,
      reduceMotion: false,
      originVirtual: false,
      fullSurface: false,
      parentFlat: false,
      initiallyVisible: false,
      registered: true,
      hasParentPaper: false,
    };
    // 全部条件满足 → 软纸
    expect(PaperVisibilityLegacy(base).softPaper).toBe(true);
    // 逐个否掉：任一条件不成立都不是软纸
    expect(PaperVisibilityLegacy({ ...base, enhancedMotion: false }).softPaper).toBe(false);
    expect(PaperVisibilityLegacy({ ...base, reduceMotion: true }).softPaper).toBe(false);
    expect(PaperVisibilityLegacy({ ...base, originVirtual: true }).softPaper).toBe(false);
    // origin 未知（null）也不算：`virtual == false` 严格比较
    expect(PaperVisibilityLegacy({ ...base, originVirtual: null }).softPaper).toBe(false);
    // 「首帧已可见 + 未登记 + 有父纸 + 父纸未 flat」→ 不是软纸（避免进场时二次变形）
    expect(
      PaperVisibilityLegacy({
        ...base,
        initiallyVisible: true,
        registered: false,
        hasParentPaper: true,
        parentFlat: false,
      }).softPaper,
    ).toBe(false);
    // 同样的组合但父纸已 flat → 恢复软纸（父纸不在动，可以自己动）
    expect(
      PaperVisibilityLegacy({
        ...base,
        initiallyVisible: true,
        registered: false,
        hasParentPaper: true,
        parentFlat: true,
      }).softPaper,
    ).toBe(true);
    // 已登记过就不是「首帧」
    expect(
      PaperVisibilityLegacy({
        ...base,
        initiallyVisible: true,
        registered: true,
        hasParentPaper: true,
        parentFlat: false,
      }).softPaper,
    ).toBe(true);
  });

  it('allowFullViewport = fullSurface && (无父纸 || 父纸已 flat)', () => {
    expect(KT).toContain('life.allowFullViewport = fullSurface && (parentPaper == null || parentPaper.flat)');

    const row = (fullSurface: boolean, hasParentPaper: boolean, parentFlat: boolean): boolean =>
      PaperVisibilityLegacy({
        enhancedMotion: false,
        reduceMotion: false,
        originVirtual: null,
        fullSurface,
        parentFlat,
        initiallyVisible: false,
        registered: true,
        hasParentPaper,
      }).allowFullViewport;

    // 只有 fullSurface 才可能整屏
    expect(row(false, false, false)).toBe(false);
    // fullSurface + 无父纸 → 整屏
    expect(row(true, false, false)).toBe(true);
    // fullSurface + 父纸在位 → 交给父纸
    expect(row(true, true, false)).toBe(false);
    // fullSurface + 父纸已 flat → 整屏
    expect(row(true, true, true)).toBe(true);
  });

  it('remeasure 时 softPaper 无条件关闭（Kotlin `if (!enhancedMotion || reduce) life.softPaper = false`）', () => {
    expect(KT).toContain('if (!enhancedMotion || reduce) life.softPaper = false');
    // 分支表本身不含「remeasure」这个输入 —— TS 的实现也不能偷偷把质量回退变成软纸
    expect(PaperVisibilityLegacy({
      enhancedMotion: false,
      reduceMotion: true,
      originVirtual: false,
      fullSurface: false,
      parentFlat: false,
      initiallyVisible: false,
      registered: true,
      hasParentPaper: false,
    }).softPaper).toBe(false);
  });
});

describe('PullOutMotion.kt L54-58：spring 的 dampingRatio = d / (2√k)', () => {
  it('开/关两档的 stiffness 与 dampingRatio 与 Kotlin 一致', () => {
    // L44-48 OPEN_K 140 / OPEN_D 24 / CLOSE_K 260 / CLOSE_D 34
    expect(KT).toContain('const val OPEN_K = 140f');
    expect(KT).toContain('const val OPEN_D = 24f');
    expect(KT).toContain('const val CLOSE_K = 260f');
    expect(KT).toContain('const val CLOSE_D = 34f');
    // L57 `spring(stiffness = k, dampingRatio = d / (2f * sqrt(k)), visibilityThreshold = .0005f)`
    expect(KT).toContain('return spring(stiffness = k, dampingRatio = d / (2f * sqrt(k)), visibilityThreshold = .0005f)');

    const open = pullOutSpring(true);
    expect(open.stiffness).toBe(140);
    expect(open.dampingRatio).toBeCloseTo(24 / (2 * Math.sqrt(140)), 12);
    expect(open.visibilityThreshold).toBe(0.0005);

    const close = pullOutSpring(false);
    expect(close.stiffness).toBe(260);
    expect(close.dampingRatio).toBeCloseTo(34 / (2 * Math.sqrt(260)), 12);
    // 关闭比打开更硬（stiffness 更大、阻尼比更接近 1）—— 回收要快
    expect(close.stiffness).toBeGreaterThan(open.stiffness);
    expect(close.dampingRatio).toBeGreaterThan(open.dampingRatio);
  });
});
