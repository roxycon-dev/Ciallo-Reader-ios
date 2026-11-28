/**
 * comicHapticsWiring.test.tsx —— 漫画阅读器三处触觉的**原生接线**（E28 / E47 / E65 的漫画半边）。
 *
 * 权威源（`androidReference()`，CI 缺 live 树时回落快照）：
 *   - `ui/comic/ComicReaderCore.kt` L1190-1201
 *       `snapshotFlow { pagerState.settledPage }.collect { if (HapticsGate.enabled)
 *        hapticView.performHapticFeedback(VIRTUAL_KEY); latestOnSpreadChanged(it) }`
 *   - `ui/comic/ComicReaderCore.kt` L1497-1500
 *       磁吸吸附**成功之后**才 `performHapticFeedback(VIRTUAL_KEY)`（越界回弹不震）
 *   - `ui/comic/ComicReaderSheets.kt` L1929-1949
 *       ```kotlin
 *       var lastEdgeHaptic by remember { mutableStateOf(0L) }
 *       val newlyAtEdge = (raw[0] == 0f && crop[0] != 0f) || (raw[1] == 0f && crop[1] != 0f) ||
 *           (raw[2] == 1f && crop[2] != 1f) || (raw[3] == 1f && crop[3] != 1f)
 *       if (newlyAtEdge && now - lastEdgeHaptic > 150L) {
 *           lastEdgeHaptic = now
 *           if (HapticsGate.enabled) view.performHapticFeedback(VIRTUAL_KEY)
 *       }
 *       ```
 *   - `ui/comic/ComicHarismCurl.kt` L219-232 —— GL 卷页落定，同一 `VIRTUAL_KEY`（本页由滚动落定覆盖）。
 *
 * 锁住五件事：
 *   1. **档位**：`VIRTUAL_KEY` → `Haptics.impact({ style: Light })`（不是 selection / notification）。
 *   2. **跃变语义**：裁边只在「刚贴上去」那一下震，沿边继续拖不再重复。
 *   3. **150ms 节流**：窗口内的第二次贴边被吞掉（Kotlin L1942）。
 *   4. **两道闸门**：`MotionProvider hapticsEnabled={false}`（设置项）与
 *      `HapticsGate.enabled = false`（进程级镜像）任一关闭即静默。
 *   5. **嵌入式抑制**：`hapticsEnabled={false}` prop 静默；**缺省是开**
 *      （旧实现缺省 false，与 Kotlin `HapticsGate.enabled` 默认 true 相反）。
 *
 * 反向断言同样重要：`navigator.vibrate` 在 iOS Safari / WKWebView 上不存在，
 * 任何一处再回到它都是「永远不震」，因此断言两个文件都只经 `useAppHaptics()`。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { HapticsGate } from '@core/glass/motion';
import { ComicCropSheet } from '@ui/components/comic/sheets/ComicCropSheet';
import { MotionProvider } from '@ui/components/feedback/Motion';
import { createComicReaderConfig, type ComicScene } from '@core/comic/comicReaderConfig';
import { SCENE_OPTIONS, type ComicSheetsConfig } from '@core/comic/comicReaderSheets';

import { androidReference } from '../helpers/androidReference';

const mocks = vi.hoisted(() => ({
  impact: vi.fn().mockResolvedValue(undefined),
  notification: vi.fn().mockResolvedValue(undefined),
  selectionChanged: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => true },
}));
vi.mock('@capacitor/haptics', () => ({
  Haptics: {
    impact: mocks.impact,
    notification: mocks.notification,
    selectionChanged: mocks.selectionChanged,
  },
  ImpactStyle: { Light: 'LIGHT', Medium: 'MEDIUM', Heavy: 'HEAVY' },
  NotificationType: { Success: 'SUCCESS' },
}));

const KT_CORE = readFileSync(
  androidReference('app/src/main/java/com/example/ui/comic/ComicReaderCore.kt'),
  'utf8',
);
const KT_SHEETS = readFileSync(
  androidReference('app/src/main/java/com/example/ui/comic/ComicReaderSheets.kt'),
  'utf8',
);

/* ── 挂载工具（仓库没有 @testing-library/react，沿用 react-dom/client + act） ── */

let container: HTMLDivElement;
let root: Root;

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** 预览画布在 jsdom 里没有布局：固定 200×200，且 1:1 的图片比例。 */
const STAGE = 200;

beforeEach(() => {
  mocks.impact.mockClear();
  mocks.notification.mockClear();
  mocks.selectionChanged.mockClear();
  HapticsGate.enabled = true;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);

  // `CropStage.measure()` 读 `clientWidth/clientHeight`；jsdom 恒为 0 → 必须 stub。
  for (const prop of ['clientWidth', 'clientHeight'] as const) {
    Object.defineProperty(HTMLElement.prototype, prop, {
      configurable: true,
      get: () => STAGE,
    });
  }
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  HapticsGate.enabled = true;
  Reflect.deleteProperty(HTMLElement.prototype, 'clientWidth');
  Reflect.deleteProperty(HTMLElement.prototype, 'clientHeight');
});

/**
 * 与 `ComicReaderPage` 传给面板的那份配置同形（`toSheetsConfig(config)`）。
 *
 * 两处必须显式转换，与 `toSheetsConfig` 逐句一致：
 *   - `ComicSheetsConfig.manualCrop` 是**可变** `number[] | null`（面板会原样喂给
 *     `initialCrop`），而 `ComicReaderConfig` 是 `readonly number[]` → 复制一份；
 *   - `scene` 两侧是不同的联合类型（面板侧只允许 `SCENE_OPTIONS` 里的值）。
 */
function sheetsConfig(manualCrop: number[] | null = null): ComicSheetsConfig {
  const base = createComicReaderConfig({ manualCrop });
  const scene: ComicScene = SCENE_OPTIONS.find((o) => o.scene === base.scene)?.scene ?? 'NONE';
  return {
    ...base,
    manualCrop: base.manualCrop === null ? null : [...base.manualCrop],
    scene,
  };
}

const loader = { loadCropPreview: () => Promise.resolve('blob:crop-preview') };

function pointer(type: string, x: number, y: number, target: HTMLElement): void {
  const event = new MouseEvent(type, {
    clientX: x,
    clientY: y,
    bubbles: true,
    cancelable: true,
    button: 0,
  });
  Object.defineProperty(event, 'pointerId', { value: 1 });
  Object.defineProperty(event, 'pointerType', { value: 'touch' });
  Object.defineProperty(event, 'isPrimary', { value: true });
  target.dispatchEvent(event);
}

/**
 * 渲染 `ComicCropSheet` 并等到裁剪画布出图（`draw !== null` 才会渲染 `CropOverlay`）。
 *
 * 两步都是 jsdom 缺布局能力导致的，真实浏览器里由浏览器自己完成：
 *   1. `<img>` 不下载，`onLoad` 永不自动触发 → 手动补 `naturalWidth/naturalHeight`
 *      再派发一次 `load`，让 `ratio` 落位；
 *   2. jsdom 没有布局，`CropStage` 的 `measure()`（`ResizeObserver`/`resize` 驱动、
 *      读 `clientWidth/clientHeight`）在 mount 时已经跑过一次，但 `ratio` 与 `box`
 *      分属两次 act 批次 → 再派发一次 `resize` 让二者在同一次渲染里交汇。
 *      这只是把浏览器「解码完成 + 布局完成」的时序在 jsdom 里补齐，不改组件行为。
 */
async function mountSheet(options: {
  readonly providerHaptics?: boolean;
  readonly propHaptics?: boolean;
  /** 缺省 = `SAVED_CROP`（用户已保存的 6% 裁边），见上方注释。 */
  readonly manualCrop?: number[] | null;
} = {}): Promise<HTMLElement> {
  const manualCrop = options.manualCrop === undefined ? [...SAVED_CROP] : options.manualCrop;
  const sheet = (
    <ComicCropSheet
      page={{ id: 'p1' }}
      loader={loader}
      config={sheetsConfig(manualCrop)}
      onDismiss={() => {}}
      onApply={() => {}}
      {...(options.propHaptics === undefined ? {} : { hapticsEnabled: options.propHaptics })}
    />
  );
  await act(async () => {
    root.render(
      options.providerHaptics === false ? (
        <MotionProvider reduceMotion={false} hapticsEnabled={false}>
          {sheet}
        </MotionProvider>
      ) : (
        sheet
      ),
    );
  });

  const img = container.querySelector<HTMLImageElement>('.cmcs-cropstage__img');
  expect(img, '预览图应已渲染').not.toBeNull();
  Object.defineProperty(img, 'naturalWidth', { configurable: true, value: STAGE });
  Object.defineProperty(img, 'naturalHeight', { configurable: true, value: STAGE });
  await act(async () => {
    img!.dispatchEvent(new Event('load'));
  });
  await act(async () => {
    window.dispatchEvent(new Event('resize'));
  });

  const canvas = container.querySelector<HTMLElement>('.cmcs-cropcanvas');
  expect(canvas, '裁剪画布应已渲染').not.toBeNull();
  canvas!.setPointerCapture = () => undefined;
  canvas!.releasePointerCapture = () => undefined;
  Object.defineProperty(canvas, 'hasPointerCapture', { configurable: true, value: () => false });
  // inline style 已按 200×200 写出（`CropStage` 的 draw），事件坐标按同一矩形换算
  canvas!.getBoundingClientRect = () =>
    ({
      left: 0,
      top: 0,
      width: STAGE,
      height: STAGE,
      right: STAGE,
      bottom: STAGE,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    }) as DOMRect;
  return canvas!;
}

/*
 * 贴边触觉的起点：**已保存的显式裁边** 0.06/0.06/0.94/0.94。
 *
 * 默认值现在是整幅 0/0/1/1（Kotlin 1926），整幅框的四条边本来就贴在 0/1 上，
 * 从它出发往边上拖不会产生 `newlyAtEdge` 跃变（Kotlin 的语义也如此）。
 * 因此这里显式挂一个「历史版本写进用户数据的 6% 裁边」：
 *   - 角点像素 12,12，`cropHandleFromPoint` 命中半径 14 × 1.6 = 22.4 → 命中 0 号角；
 *   - 往左上拖到 (0,0) ⇒ left/top 同时被钳到 0 ⇒ `newlyAtEdge` 成立。
 * 顺带钉住「已保存的显式裁边（含历史 .06）必须原样沿用、不被新默认值改写」。
 */
const SAVED_CROP = [0.06, 0.06, 0.94, 0.94] as const;
const CORNER = 12;

/** 一次「按下 → 拖到 (0,0)」的手势（不抬手，便于同一会话内继续拖）。 */
async function dragCornerToEdge(canvas: HTMLElement): Promise<void> {
  await act(async () => {
    pointer('pointerdown', CORNER, CORNER, canvas);
  });
  await act(async () => {
    pointer('pointermove', 0, 0, canvas);
  });
}

describe('ComicReaderSheets.kt L1929-1949：裁边贴边触觉', () => {
  it('Kotlin 原文：newlyAtEdge 跃变判定 + 150ms 节流 + HapticsGate.enabled 闸门', () => {
    expect(KT_SHEETS).toContain('var lastEdgeHaptic by remember { mutableStateOf(0L) }');
    expect(KT_SHEETS).toContain('val newlyAtEdge =');
    expect(KT_SHEETS).toContain('(raw[2] == 1f && crop[2] != 1f) || (raw[3] == 1f && crop[3] != 1f)');
    expect(KT_SHEETS).toContain('if (newlyAtEdge && now - lastEdgeHaptic > 150L) {');
    expect(KT_SHEETS).toContain('if (com.example.ui.feedback.HapticsGate.enabled) {');
    expect(KT_SHEETS).toContain(
      'view.performHapticFeedback(android.view.HapticFeedbackConstants.VIRTUAL_KEY)',
    );
  });

  it('贴到边那一下 → impact({ style: Light })（VIRTUAL_KEY 档，不是 selection/notification）', async () => {
    const canvas = await mountSheet();
    await dragCornerToEdge(canvas);

    expect(mocks.impact).toHaveBeenCalledTimes(1);
    expect(mocks.impact).toHaveBeenNthCalledWith(1, { style: 'LIGHT' });
    expect(mocks.selectionChanged).not.toHaveBeenCalled();
    expect(mocks.notification).not.toHaveBeenCalled();
  });

  it('沿边继续拖不重复震（跃变语义，旧实现每个 pointermove 都震）', async () => {
    const now = vi.spyOn(performance, 'now');
    try {
      now.mockReturnValue(1_000);
      const canvas = await mountSheet();
      await dragCornerToEdge(canvas);
      expect(mocks.impact).toHaveBeenCalledTimes(1);

      // ⚠️ 时钟必须**越过** 150ms 窗口，否则「不震」可能只是被节流吞掉，
      // 测不出 `newlyAtEdge` 这条语义（两者是独立的去重手段，要分别钉住）。
      // 已经贴在 0/0，再沿边滑动（仍是 0/0）——跃变不成立 → 不新增。
      let t = 1_000;
      for (const [x, y] of [
        [0, 0],
        [0, 0],
        [0, 0],
      ] as const) {
        t += 500;
        now.mockReturnValue(t);
        await act(async () => {
          pointer('pointermove', x, y, canvas);
        });
      }
      expect(mocks.impact).toHaveBeenCalledTimes(1);
    } finally {
      now.mockRestore();
    }
  });

  it('150ms 窗口内「擦出去再贴回来」只算一声（Kotlin L1942 节流）', async () => {
    const now = vi.spyOn(performance, 'now');
    try {
      now.mockReturnValue(1_000);
      const canvas = await mountSheet();
      await dragCornerToEdge(canvas);
      expect(mocks.impact).toHaveBeenCalledTimes(1);

      // 离开边（+40ms），再在窗口内贴回来（+80ms → 距上次仅 80ms）
      now.mockReturnValue(1_040);
      await act(async () => {
        pointer('pointermove', 80, 80, canvas);
      });
      now.mockReturnValue(1_080);
      await act(async () => {
        pointer('pointermove', 0, 0, canvas);
      });
      // 跃变成立但被 150ms 窗口吞掉
      expect(mocks.impact).toHaveBeenCalledTimes(1);

      // 窗口外（+200ms）再贴一次 → 恢复
      now.mockReturnValue(1_300);
      await act(async () => {
        pointer('pointermove', 80, 80, canvas);
      });
      now.mockReturnValue(1_340);
      await act(async () => {
        pointer('pointermove', 0, 0, canvas);
      });
      expect(mocks.impact).toHaveBeenCalledTimes(2);
    } finally {
      now.mockRestore();
    }
  });

  it('全局设置项关闭（MotionProvider hapticsEnabled=false）→ 贴边不震', async () => {
    const canvas = await mountSheet({ providerHaptics: false });
    await dragCornerToEdge(canvas);
    expect(mocks.impact).not.toHaveBeenCalled();
  });

  it('进程级 HapticsGate.enabled=false → 贴边不震', async () => {
    HapticsGate.enabled = false;
    const canvas = await mountSheet();
    await dragCornerToEdge(canvas);
    expect(mocks.impact).not.toHaveBeenCalled();
  });

  it('嵌入式抑制 hapticsEnabled={false} → 贴边不震；缺省即开（与 Kotlin 默认 true 一致）', async () => {
    const canvas = await mountSheet({ propHaptics: false });
    await dragCornerToEdge(canvas);
    expect(mocks.impact).not.toHaveBeenCalled();
  });
});

describe('ComicReaderCore.kt：VIRTUAL_KEY 档位与两道闸门', () => {
  it('Kotlin 原文：Pager 落定 / 磁吸吸附成功 / GL 卷页落定都用 VIRTUAL_KEY + HapticsGate.enabled', () => {
    // Pager 落定（L1190-1201）
    expect(KT_CORE).toContain('snapshotFlow { pagerState.settledPage }');
    expect(KT_CORE).toContain('if (com.example.ui.feedback.HapticsGate.enabled) {');
    // 磁吸（L1497-1500）与落定同一个常量
    const virtualKeyCalls = KT_CORE.match(
      /performHapticFeedback\(android\.view\.HapticFeedbackConstants\.VIRTUAL_KEY\)/g,
    );
    expect(virtualKeyCalls).not.toBeNull();
    expect(virtualKeyCalls!.length).toBeGreaterThanOrEqual(2);
  });
});

/* ── 平台边界：不许再回到 navigator.vibrate ── */

describe('iOS 平台边界（E28/E47/E65）', () => {
  const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');
  const pageSrc = readFileSync(path.join(REPO_ROOT, 'src/ui/pages/ComicReaderPage.tsx'), 'utf8');
  const cropSrc = readFileSync(
    path.join(REPO_ROOT, 'src/ui/components/comic/sheets/ComicCropSheet.tsx'),
    'utf8',
  );

  /** 去掉注释行/块，只剩可执行代码（文件头的「不再用 navigator.vibrate」说明不算实现）。 */
  function stripComments(src: string): string {
    return src
      .split('\n')
      .filter((line) => !/^\s*(\*|\/\/|\/\*)/.test(line))
      .join('\n');
  }

  it('两个文件都经 useAppHaptics()，代码里不再直调 navigator.vibrate', () => {
    for (const src of [pageSrc, cropSrc]) {
      const code = stripComments(src);
      expect(code).toContain("import { useAppHaptics } from '@ui/components/feedback/Motion';");
      expect(code).toContain('useAppHaptics()');
      expect(code).not.toContain('navigator.vibrate');
    }
  });

  it('裁边面板的 hapticsEnabled 缺省是开（旧实现缺省 false，与 Kotlin 默认 true 相反）', async () => {
    const canvas = await mountSheet(); // 不传 hapticsEnabled
    await dragCornerToEdge(canvas);
    expect(mocks.impact).toHaveBeenCalledTimes(1);
  });
});
