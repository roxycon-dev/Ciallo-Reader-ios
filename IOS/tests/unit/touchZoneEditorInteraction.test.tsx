/**
 * touchZoneEditorInteraction.test.tsx — 1.6.9 触控分区编辑器的**真实几何 / 预览 / 编辑 / 保存语义**。
 *
 * 参照源（只读）：`novel-reader/app/src/main/java/com/example/ui/reader/TouchZoneEditor.kt`
 * （versionName 1.6.9，449 行）与 `…/TouchZones.kt`（`ZoneHandle` / `dragTouchZone`）。
 *
 * 为什么单独成文件：`tests/unit/newSettingsScreens.test.tsx` 的 ③ 组写于 1.6.4，
 * 断言的是当时那一版的工具栏文案（`设置功能` / `恢复原有默认`）与「每个分区都画标签」。
 * 1.6.9 把这几处**故意**改了（见下方各用例的 Kotlin 行号），所以新语义在这里固定，
 * 不去改动那个共享用例（避免混淆「1.6.4 回归」与「1.6.9 差异」两类证据）。
 *
 * 覆盖的是**改得动、看得见**的差异，而不是补一大堆没人调用的代码：
 *   · L106/L176/L187  八向 `ZoneHandle`、15dp 内缩、25dp 命中半径（角 + 边）
 *   · L213-214        `dragTouchZone(target, handle, delta, snapDistance)` → 9dp 吸附
 *   · L195-235        touch-slop 之前不动 draft / 不改选中；取消时回滚
 *   · L222-223        抬手不展开工具面板（`selectedId = target.id` 是整条分支）
 *   · L240-242        校准示意只在 `calibrating` 时绘制
 *   · L89             预览 `draft?.takeIf { it.isNotEmpty() }`，且不再广播 `resetZones`
 *   · L315-318        切走 PAGE ⇒ `distanceDp = null`，且**不**自动开始校准
 *   · L320-330        滑杆只在 `distanceDp != null` 时出现；`使用默认距离` / `手动调整`
 *   · L245-257/91-97  `geometryOnly` 全屏调整 + 三档 Escape
 *   · L340-345        收起范围行只在 `calibrating || distanceDp != null` 时出现
 */

import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import TouchZoneEditor, {
  ZONE_HANDLE_INSET_DP,
  createTouchZone,
  type TouchZone,
  type TouchZoneConfig,
} from '@ui/components/reader/TouchZoneEditor';
import { dragTouchZone, zoneHandlePoint } from '@core/reader/touchZones';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
});

/* ── 挂载工具（仓库没有 @testing-library/react，沿用 react-dom/client + act） ── */

interface Mounted {
  readonly root: Root;
  readonly host: HTMLDivElement;
}

const mounted: Mounted[] = [];

const VIEW_W = 300;
const VIEW_H = 600;

/** 固定矩形：`left .2 / top .2 / right .8 / bottom .8` ⇒ 像素 60,120 → 240,480。 */
const ZONE: TouchZone = createTouchZone('zone-a', {
  left: 0.2,
  top: 0.2,
  right: 0.8,
  bottom: 0.8,
  swipe: 'PAGE',
});

const DEFAULT_DISTANCE = 45;

async function mount(node: ReactNode): Promise<Mounted> {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => {
    root.render(node);
  });
  const entry: Mounted = { root, host };
  mounted.push(entry);
  return entry;
}

afterEach(async () => {
  for (const entry of mounted.splice(0)) {
    await act(async () => {
      entry.root.unmount();
    });
    entry.host.remove();
  }
  resizeObservers.length = 0;
  vi.unstubAllGlobals();
});

beforeEach(() => {
  document.body.innerHTML = '';
  installResizeObserver();
});

/** jsdom 不做布局：给编辑层一个固定的视口矩形，并补上缺失的指针捕获 API。 */
function stubLayerBox(host: HTMLDivElement): void {
  const layer = host.querySelector<HTMLElement>('[data-testid="tze_layer"]');
  if (layer === null) throw new Error('tze_layer missing');
  layer.getBoundingClientRect = () =>
    ({
      left: 0,
      top: 0,
      width: VIEW_W,
      height: VIEW_H,
      right: VIEW_W,
      bottom: VIEW_H,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    }) as DOMRect;
  layer.setPointerCapture = () => undefined;
  layer.releasePointerCapture = () => undefined;
  (layer as HTMLElement & { hasPointerCapture?: () => boolean }).hasPointerCapture = () => false;
}

/* jsdom 没有 ResizeObserver：装一个可手动触发的版本，让 `layerSize`（手柄/标签/校准示意
   都依赖它）在矩形 stub 之后重新量一次。 */
const resizeObservers: { callback: () => void }[] = [];

function installResizeObserver(): void {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      private readonly entry: { callback: () => void };
      constructor(callback: () => void) {
        this.entry = { callback };
        resizeObservers.push(this.entry);
      }
      observe(): void {
        this.entry.callback();
      }
      unobserve(): void {}
      disconnect(): void {
        const index = resizeObservers.indexOf(this.entry);
        if (index >= 0) resizeObservers.splice(index, 1);
      }
    },
  );
}

/** stub 完矩形后重跑一次测量，等价于真实浏览器里的首帧 `onGloballyPositioned`。 */
async function remeasure(): Promise<void> {
  await act(async () => {
    for (const entry of [...resizeObservers]) entry.callback();
  });
}

function pointer(type: string, x: number, y: number, id = 1): PointerEvent {
  const event = new MouseEvent(type, {
    clientX: x,
    clientY: y,
    bubbles: true,
    cancelable: true,
    button: 0,
  });
  Object.defineProperty(event, 'pointerId', { value: id });
  Object.defineProperty(event, 'pointerType', { value: 'touch' });
  Object.defineProperty(event, 'isPrimary', { value: id === 1 });
  return event as unknown as PointerEvent;
}

/** 一段 DOWN → MOVE… → UP 的手势，全部派发在编辑层上。 */
async function gesture(
  host: HTMLDivElement,
  from: readonly [number, number],
  moves: readonly (readonly [number, number])[],
  options: { readonly up?: boolean; readonly cancel?: boolean } = {},
): Promise<void> {
  const layer = host.querySelector<HTMLElement>('[data-testid="tze_layer"]');
  if (layer === null) throw new Error('tze_layer missing');
  await act(async () => {
    layer.dispatchEvent(pointer('pointerdown', from[0], from[1]));
  });
  for (const [x, y] of moves) {
    await act(async () => {
      layer.dispatchEvent(pointer('pointermove', x, y));
    });
  }
  if (options.cancel === true) {
    await act(async () => {
      const last = moves[moves.length - 1] ?? from;
      layer.dispatchEvent(pointer('pointercancel', last[0], last[1]));
    });
    return;
  }
  if (options.up !== false) {
    const last = moves[moves.length - 1] ?? from;
    await act(async () => {
      layer.dispatchEvent(pointer('pointerup', last[0], last[1]));
    });
  }
}

function buttonByText(host: HTMLElement, label: string): HTMLButtonElement {
  const found = [...host.querySelectorAll('button')].find((el) =>
    (el.textContent ?? '').includes(label),
  );
  if (found === undefined) throw new Error(`button not found: ${label}`);
  return found as HTMLButtonElement;
}

function hasButton(host: HTMLElement, label: string): boolean {
  return [...host.querySelectorAll('button')].some((el) =>
    (el.textContent ?? '').includes(label),
  );
}

async function click(element: HTMLElement): Promise<void> {
  await act(async () => {
    element.click();
  });
}

function escape(): Promise<void> {
  return act(async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  });
}

/** 选区框的像素矩形（从 inline 百分比还原，独立于 jsdom 的布局能力）。 */
function zoneRect(host: HTMLElement, index = 0): {
  left: number;
  top: number;
  right: number;
  bottom: number;
} {
  const element = host.querySelector<HTMLElement>(`[data-testid="tze_zone_${String(index)}"]`);
  if (element === null) throw new Error(`zone ${String(index)} missing`);
  const pct = (value: string): number => Number.parseFloat(value);
  const left = (pct(element.style.left) / 100) * VIEW_W;
  const top = (pct(element.style.top) / 100) * VIEW_H;
  const width = (pct(element.style.width) / 100) * VIEW_W;
  const height = (pct(element.style.height) / 100) * VIEW_H;
  return { left, top, right: left + width, bottom: top + height };
}

/** 打开编辑器，读回最近一次 `onPreview` 的 draft。 */
function previewSpy(): ReturnType<typeof vi.fn<(zones: TouchZoneConfig, trying: boolean) => void>> {
  return vi.fn<(zones: TouchZoneConfig, trying: boolean) => void>();
}

async function mountEditor(
  extra: Partial<Parameters<typeof TouchZoneEditor>[0]> = {},
  zones: TouchZoneConfig = null,
): Promise<Mounted & { onPreview: ReturnType<typeof previewSpy> }> {
  const onPreview = previewSpy();
  const m = await mount(
    <TouchZoneEditor
      zones={zones}
      defaults={[ZONE]}
      defaultDistanceDp={DEFAULT_DISTANCE}
      onSave={() => undefined}
      onDismiss={() => undefined}
      onPreview={onPreview}
      {...extra}
    />,
  );
  stubLayerBox(m.host);
  await remeasure();
  return { ...m, onPreview };
}

/**
 * 最近一次预览里的第一个分区。
 *
 * 注意：结束/取消一次拖动后，组件可能把 draft 回滚（预览仍是数组），也可能因为
 * 空列表而广播 `null`。断言几何时取**最后一个非 null** 快照，才能区分
 * 「回滚成 0.2」与「根本没有快照」。
 */
function lastPreviewZone(onPreview: ReturnType<typeof previewSpy>): TouchZone | null {
  for (let index = onPreview.mock.calls.length - 1; index >= 0; index -= 1) {
    const zones = onPreview.mock.calls[index]?.[0];
    if (zones !== null && zones !== undefined) return zones[0] ?? null;
  }
  return null;
}

/* ══════════════════════════════════════════════════════════════════════════════
   ① 几何：八向手柄 / 内缩 / 吸附
   ══════════════════════════════════════════════════════════════════════════════ */

describe('几何：`ZoneHandle` 八向手柄（Kotlin L106 / L136-153 / L176）', () => {
  it('选中分区渲染八个手柄，位置 = `zoneHandlePoint` 且不被裁到视口外', async () => {
    const { host } = await mountEditor({}, [ZONE]);
    const rect = zoneRect(host);

    const grips = [...host.querySelectorAll<HTMLElement>('.tze__grip')];
    expect(grips).toHaveLength(8);
    // Kotlin `ZoneHandle.entries` 的声明顺序
    expect(grips.map((grip) => grip.dataset['handle'])).toEqual([
      'TOP_LEFT',
      'TOP',
      'TOP_RIGHT',
      'RIGHT',
      'BOTTOM_RIGHT',
      'BOTTOM',
      'BOTTOM_LEFT',
      'LEFT',
    ]);

    // 内缩 15dp 只在手柄会落到视口边缘时才生效（`coerceIn(edge, span - edge)`）：
    // 矩形内缩的区（.2…8）手柄正好落在角上。
    const inner = zoneHandlePoint(
      'TOP_LEFT',
      ZONE,
      { width: VIEW_W, height: VIEW_H },
      ZONE_HANDLE_INSET_DP,
    );
    expect(inner).toEqual({ x: rect.left, y: rect.top });
    expect(Number.parseFloat(grips[0]?.style.left ?? '')).toBeCloseTo(inner.x, 6);
    expect(Number.parseFloat(grips[0]?.style.top ?? '')).toBeCloseTo(inner.y, 6);

    // 贴满视口的分区：手柄被推进 15dp，否则会画到屏幕外点不到。
    const fullBleed = createTouchZone('full', { left: 0, top: 0, right: 1, bottom: 1 });
    expect(
      zoneHandlePoint('TOP_LEFT', fullBleed, { width: VIEW_W, height: VIEW_H }, ZONE_HANDLE_INSET_DP),
    ).toEqual({ x: ZONE_HANDLE_INSET_DP, y: ZONE_HANDLE_INSET_DP });
    expect(
      zoneHandlePoint('BOTTOM_RIGHT', fullBleed, { width: VIEW_W, height: VIEW_H }, ZONE_HANDLE_INSET_DP),
    ).toEqual({ x: VIEW_W - ZONE_HANDLE_INSET_DP, y: VIEW_H - ZONE_HANDLE_INSET_DP });
  });

  it('边手柄是 2.5×1.25 药丸、角手柄是圆点，与 Kotlin L139-151 一致', async () => {
    const { host } = await mountEditor();
    const grip = (handle: string): HTMLElement => {
      const found = host.querySelector<HTMLElement>(`.tze__grip[data-handle="${handle}"]`);
      if (found === null) throw new Error(`grip ${handle} missing`);
      return found;
    };
    // TOP / BOTTOM：横放药丸 ⇒ w = 7*2.5 = 17.5, h = 7*1.25 = 8.75
    expect(Number.parseFloat(grip('TOP').style.width)).toBeCloseTo(17.5, 6);
    expect(Number.parseFloat(grip('TOP').style.height)).toBeCloseTo(8.75, 6);
    // LEFT / RIGHT：竖放药丸
    expect(Number.parseFloat(grip('LEFT').style.width)).toBeCloseTo(8.75, 6);
    expect(Number.parseFloat(grip('LEFT').style.height)).toBeCloseTo(17.5, 6);
    // 角：圆点（直径 14）+ 63% 内芯
    expect(Number.parseFloat(grip('TOP_LEFT').style.width)).toBeCloseTo(14, 6);
    expect(grip('TOP_LEFT').querySelector('.tze__grip-core')).not.toBeNull();
    expect(grip('TOP').querySelector('.tze__grip-core')).toBeNull();
  });

  it('拖动角手柄只动被抓住的两条边（Kotlin `dragTouchZone`）', async () => {
    const { host, onPreview } = await mountEditor({}, [ZONE]);
    const rect = zoneRect(host);
    // 抓住左上角手柄（这个分区不贴边 ⇒ 手柄正好在角上，60,120），向右下拖 30px / 60px
    await gesture(host, [rect.left, rect.top], [[rect.left + 30, rect.top + 60]]);
    const zone = lastPreviewZone(onPreview);
    expect(zone).not.toBeNull();
    // TOP_LEFT ⇒ 只改 left/top，right/bottom 保持 .8
    expect(zone?.left).toBeCloseTo(0.2 + 30 / VIEW_W, 3);
    expect(zone?.top).toBeCloseTo(0.2 + 60 / VIEW_H, 3);
    expect(zone?.right).toBe(0.8);
    expect(zone?.bottom).toBe(0.8);
  });

  it('拖动到距边缘 9dp 内吸附到 0 / 1（Kotlin L177 `snapMargin`）', async () => {
    const { host, onPreview } = await mountEditor({}, [ZONE]);
    const rect = zoneRect(host);
    // 左上角拖到 x≈6px、y≈4px：落在 9dp 吸附边距内 ⇒ 吸附成 0
    await gesture(host, [rect.left, rect.top], [[6, 4]]);
    const zone = lastPreviewZone(onPreview);
    expect(zone?.left).toBe(0);
    expect(zone?.top).toBe(0);

    // 对照：只拖到 40px 处不吸附（> 9dp）
    const noSnap = dragTouchZone(
      ZONE,
      'TOP_LEFT',
      { x: -0.05, y: -0.05 },
      { x: 9 / VIEW_W, y: 9 / VIEW_H },
    );
    expect(noSnap.left).toBeCloseTo(0.15, 6);
    expect(noSnap.top).toBeCloseTo(0.15, 6);
  });

  it('整块拖动按 `delta` 平移，不改变宽高（Kotlin `handle == null`）', async () => {
    const { host, onPreview } = await mountEditor({}, [ZONE]);
    // 从矩形正中心（不是手柄）按下
    await gesture(host, [150, 300], [[190, 330]]);
    const zone = lastPreviewZone(onPreview);
    expect(zone?.left).toBeCloseTo(0.2 + 40 / VIEW_W, 3);
    expect(zone?.right).toBeCloseTo(0.8 + 40 / VIEW_W, 3);
    expect(zone?.top).toBeCloseTo(0.2 + 30 / VIEW_H, 3);
    expect(zone?.bottom).toBeCloseTo(0.8 + 30 / VIEW_H, 3);
    expect((zone?.right ?? 0) - (zone?.left ?? 0)).toBeCloseTo(0.6, 6);
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
   ② 指针语义：slop / 取消回滚 / 抬手不展开工具
   ══════════════════════════════════════════════════════════════════════════════ */

describe('指针语义（Kotlin L195-236）', () => {
  it('未越过 touch slop 的移动不改写 draft', async () => {
    const { host, onPreview } = await mountEditor({}, [ZONE]);
    const before = onPreview.mock.calls.length;
    await gesture(host, [150, 300], [[153, 302]], { up: false });
    // 只允许「选中」这一路的派生，几何一律不变
    expect(onPreview.mock.calls.length).toBeGreaterThanOrEqual(before);
    const zoneAfter = lastPreviewZone(onPreview);
    expect(zoneAfter?.left).toBe(0.2);
    expect(zoneAfter?.top).toBe(0.2);
    expect(zoneAfter?.right).toBe(0.8);
    expect(zoneAfter?.bottom).toBe(0.8);
  });

  it('拖动被取消时回滚到按下前的 draft（`finally { draft = draftBeforeDrag }`）', async () => {
    const { host, onPreview } = await mountEditor({}, [ZONE]);
    await gesture(host, [150, 300], [[220, 380]], { cancel: true });
    const zone = lastPreviewZone(onPreview);
    expect(zone?.left).toBe(0.2);
    expect(zone?.top).toBe(0.2);
    expect(zone?.right).toBe(0.8);
    expect(zone?.bottom).toBe(0.8);
  });

  it('点一下分区只改选中，不展开工具面板（L222-223 整条分支只有 `selectedId`）', async () => {
    const { host } = await mountEditor();
    const second: TouchZone = createTouchZone('zone-b', {
      left: 0.1,
      top: 0.1,
      right: 0.3,
      bottom: 0.3,
    });
    await act(async () => {
      mounted[0]?.root.render(
        <TouchZoneEditor
          zones={[ZONE, second]}
          defaults={[ZONE]}
          defaultDistanceDp={DEFAULT_DISTANCE}
          onSave={() => undefined}
          onDismiss={() => undefined}
        />,
      );
    });
    stubLayerBox(host);
    // 默认选中第一条 ⇒ 点在第二条上
    await gesture(host, [60, 120], [], {});
    expect(host.querySelector('.tze__controls--open')).toBeNull();
    // 且标签只画在选中的那一条上（Kotlin L158 `selectedLayer && …`）
    expect(host.querySelectorAll('.tze__zone-label')).toHaveLength(1);
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
   ③ 预览语义
   ══════════════════════════════════════════════════════════════════════════════ */

describe('预览（Kotlin L89 / L90）', () => {
  it('首帧预览 draft（null），重置后仍预览 null，不广播 resetZones', async () => {
    const resetZone = createTouchZone('reset-a', { tap: 'PREVIOUS' });
    const { host, onPreview } = await mountEditor({ resetZones: [resetZone] });
    expect(onPreview).toHaveBeenLastCalledWith(null, false);

    await click(buttonByText(host, '分区动作'));
    await click(buttonByText(host, '重置当前模式'));
    // 1.6.9 去掉了 `if (resetRequested && draft == null) resetZones`：重置 = 回到默认手势
    expect(onPreview.mock.calls.at(-1)).toEqual([null, false]);
    expect(onPreview.mock.calls.some(([zones]) => zones?.[0] === resetZone)).toBe(
      false,
    );
  });

  it('空 draft 预览成 null（`draft?.takeIf { it.isNotEmpty() }`）', async () => {
    const { host, onPreview } = await mountEditor();
    await click(buttonByText(host, '分区动作'));
    await click(host.querySelector('.tze__delete') as HTMLElement);
    expect(onPreview.mock.calls.at(-1)).toEqual([null, false]);
  });

  it('试读把未保存的 draft 以 trying = true 广播出去', async () => {
    const { host, onPreview } = await mountEditor({ zones: [ZONE] });
    await click(buttonByText(host, '试读'));
    const [zones, trying] = onPreview.mock.calls.at(-1) ?? [];
    expect(trying).toBe(true);
    expect(zones?.[0]?.id).toBe('zone-a');
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
   ④ 编辑语义：滑动行为 / 距离控件
   ══════════════════════════════════════════════════════════════════════════════ */

describe('编辑：滑动行为与距离（Kotlin L315-333）', () => {
  it('切走 PAGE 会清空 distanceDp，切回不恢复，且不自动开始校准', async () => {
    const withDistance = createTouchZone('zone-a', {
      left: 0.2,
      top: 0.2,
      right: 0.8,
      bottom: 0.8,
      swipe: 'PAGE',
      distanceDp: 120,
    });
    const { host, onPreview } = await mountEditor({}, [withDistance]);
    await click(buttonByText(host, '分区动作'));
    expect(hasButton(host, '使用默认距离')).toBe(true);

    await click(buttonByText(host, '禁用此区滑动'));
    expect(lastPreviewZone(onPreview)?.swipe).toBe('NONE');
    expect(lastPreviewZone(onPreview)?.distanceDp).toBeNull();

    // 切回 PAGE：distanceDp 仍是 null，且没有进入校准（副标题保持静止态文案）
    await click(buttonByText(host, '跟随阅读模式'));
    expect(lastPreviewZone(onPreview)?.distanceDp).toBeNull();
    expect(host.querySelector('.tze__bar-subtitle')?.textContent).toBe(
      '原尺寸阅读画面 · 拖动移动 / 四角缩放',
    );
  });

  it('distanceDp 为空时不渲染滑杆，只给「校准滑动 / 手动调整」', async () => {
    const { host } = await mountEditor();
    await click(buttonByText(host, '分区动作'));
    expect(host.querySelector('input[type="range"]')).toBeNull();
    expect(hasButton(host, '校准滑动')).toBe(true);
    expect(hasButton(host, '手动调整')).toBe(true);
    expect(hasButton(host, '使用默认距离')).toBe(false);

    await click(buttonByText(host, '手动调整'));
    // 手动调整把阅读器自己的阈值（45）落成显式距离
    const range = host.querySelector<HTMLInputElement>('input[type="range"]');
    expect(range).not.toBeNull();
    expect(range?.value).toBe('45');
    expect(host.querySelector('[data-testid="tze_range_caption"]')?.textContent).toBe(
      '触发距离 45 dp',
    );
    expect(hasButton(host, '使用默认距离')).toBe(true);
  });

  it('「使用默认距离」把 distanceDp 清回 null', async () => {
    const withDistance = createTouchZone('zone-a', {
      left: 0.2,
      top: 0.2,
      right: 0.8,
      bottom: 0.8,
      distanceDp: 120,
    });
    const { host, onPreview } = await mountEditor({}, [withDistance]);
    await click(buttonByText(host, '分区动作'));
    await click(buttonByText(host, '使用默认距离'));
    expect(lastPreviewZone(onPreview)?.distanceDp).toBeNull();
    expect(host.querySelector('input[type="range"]')).toBeNull();
  });

  it('收起时的范围行只在 calibrating 或已有自定义距离时出现（L340-345）', async () => {
    const bare = await mountEditor();
    expect(bare.host.querySelector('.tze__range-row')).toBeNull();

    const withDistance = createTouchZone('zone-a', { distanceDp: 120 });
    const { host } = await mountEditor({}, [withDistance]);
    expect(host.querySelector('.tze__range-row')?.textContent).toContain('触发距离 120 dp');
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
   ⑤ 校准 / 全屏调整
   ══════════════════════════════════════════════════════════════════════════════ */

describe('校准与全屏调整（Kotlin L240-242 / L245-257 / L91-97）', () => {
  it('校准示意只在 calibrating 时绘制', async () => {
    const { host } = await mountEditor();
    expect(host.querySelector('[data-testid="tze_art"]')).toBeNull();
    await click(buttonByText(host, '分区动作'));
    await click(buttonByText(host, '校准滑动'));
    expect(host.querySelector('.tze__bar-subtitle')?.textContent).toBe(
      '试着用自己最舒适的方式滑动一页',
    );
    expect(host.querySelector('[data-testid="tze_art"]')).not.toBeNull();
  });

  it('校准达标（≥12dp）后写入距离并显示完成文案', async () => {
    const { host, onPreview } = await mountEditor();
    await click(buttonByText(host, '分区动作'));
    await click(buttonByText(host, '校准滑动'));
    // 在选区内滑动 150px
    await gesture(host, [150, 300], [[150, 450]]);
    expect(lastPreviewZone(onPreview)?.distanceDp).toBeCloseTo(150, 3);
    expect(host.querySelector('.tze__bar-subtitle')?.textContent).toBe(
      '✓ 已记住你的手势 · 可继续微调',
    );
  });

  it('「全屏调整」隐藏工具栏，只留「完成调整」，Escape 逐级退回', async () => {
    const onDismiss = vi.fn<() => void>();
    const { host } = await mountEditor({ onDismiss });
    await click(host.querySelector('.tze__expand') as HTMLElement);

    expect(host.querySelector('.tze__bar--tools')).toBeNull();
    expect(host.querySelector('.tze__done')).not.toBeNull();
    expect(hasButton(host, '完成调整')).toBe(true);
    // 全屏调整时标签也让位（Kotlin L158 `!geometryOnly`）
    expect(host.querySelector('.tze__zone-label')).toBeNull();

    await escape();
    expect(host.querySelector('.tze__bar--tools')).not.toBeNull();
    expect(onDismiss).not.toHaveBeenCalled();

    await escape();
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('试读时 Escape 先回编辑，再退出', async () => {
    const onDismiss = vi.fn<() => void>();
    const { host } = await mountEditor({ onDismiss });
    await click(buttonByText(host, '试读'));
    expect(host.querySelector('.tze__done-caption')?.textContent).toBe('正在真实试读');

    await escape();
    expect(host.querySelector('.tze__bar-title')?.textContent).toBe('自定义触控分区');
    expect(onDismiss).not.toHaveBeenCalled();

    await escape();
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
   ⑥ 保存 / 添加
   ══════════════════════════════════════════════════════════════════════════════ */

describe('保存与添加（Kotlin L280-291）', () => {
  it('「添加分区」选中新分区并**展开**工具（1.6.9 不再 startCalibration）', async () => {
    const onSave = vi.fn<(zones: TouchZoneConfig) => void>();
    const { host } = await mountEditor({ onSave, makeZoneId: () => 'zone-new' });
    await click(buttonByText(host, '添加分区'));

    expect(host.querySelector('.tze__controls--open')).not.toBeNull();
    expect(host.querySelector('.tze__section-title')?.textContent).toBe('分区 2');
    // 未进入校准
    expect(host.querySelector('.tze__bar-subtitle')?.textContent).toBe(
      '原尺寸阅读画面 · 拖动移动 / 四角缩放',
    );

    await click(buttonByText(host, '保存'));
    const saved = onSave.mock.calls.at(-1)?.[0] as TouchZone[];
    expect(saved.map((zone) => zone.id)).toEqual(['zone-a', 'zone-new']);
  });

  it('重置后保存会先回调 onRestoreDefault', async () => {
    const order: string[] = [];
    const resetZone = createTouchZone('reset-a');
    const { host } = await mountEditor({
      resetZones: [resetZone],
      onRestoreDefault: () => order.push('restore'),
      onSave: () => order.push('save'),
    });
    await click(buttonByText(host, '分区动作'));
    await click(buttonByText(host, '重置当前模式'));
    await click(buttonByText(host, '保存'));
    expect(order).toEqual(['restore', 'save']);
  });
});
