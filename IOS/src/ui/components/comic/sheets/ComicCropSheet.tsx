/**
 * ComicCropSheet.tsx — 手动裁边编辑器（整屏深色 overlay，不是底部面板）。
 *
 * Kotlin 行号映射（`ComicReaderSheets.kt`，Android 1.6.9 实际文件行号）：
 *   - 1906–1994 ComicCropSheet
 *   - 1916–1922 `rememberAsyncState { loader.loadPreview(page, Geometry(), Toning()) }`（小图）
 *   - 1923–1928 `crop` state：已有手动裁边则**原样**用之，否则默认整幅 0/0/1/1
 *   - 1929–1931 `LocalView.current`（裁边框贴边轻触觉）/ `lastEdgeHaptic`
 *   - 1933–1949 `onCropChangeWithHaptic`：最小 5% 钳制 + 贴边触觉
 *   - 1951–1958 `Box(fillMaxSize, paperSurface, background(0xEE000000), statusBarsPadding, navigationBarsPadding)`
 *   - 1960–1971 顶栏：标题「手动裁边」+「重置」/「取消」/「保存」
 *   - 1972      提示 `tr("拖动角与边调整范围，拖动框内移动选区。")`（本仓同串同 `tr()`）
 *   - 1975–1984 `BoxWithImageLayout { CropCanvas(...) }`
 *   - 1986–1991 底部读数 `L ..% · T ..% · R ..% · B ..%`
 *   - 1996–2034 BoxWithImageLayout（按图片比例 fit 到可用区域）
 *   - 2036–2146 CropCanvas（四角 + 四边拖动；遮罩 / 裁剪框 / 三分线 / 手柄绘制）
 *     注：Kotlin 2044 的 `active = 8`（框内移动选区）与 2074 的行内命中**已**移植
 *     （`CROP_FRAME_HANDLE` + `applyCropFrameDrag`，与四角 / 四边拖动同一套 Pointer Events）。
 *     （早前这里写着「未移植」，与本文件 `onPointerMove` 的 `CROP_FRAME_HANDLE` 分支矛盾，
 *     已按实际代码更正：L1972 的提示语正是要求「拖动框内移动选区」。）
 *
 * 适配与跳过：
 *   - L1919 `loader.loadPreview(page, Geometry(), Toning())`（**默认**几何/色调，
 *     与设置面板的实时预览不同）→ `loader.loadCropPreview(page)`，返回 URL。
 *   - L1923–1927 `remember(config.manualCrop) { … }`：`manualCrop` 变化时重取
 *     初值 —— 采用 React 官方「把 key 存进 state、渲染期比对」的写法
 *     （`cropBox.key` vs `manualCropKey`），既不 setState-in-effect 也不需要 key。
 *     **保存过的显式裁边原样沿用**（含历史上被默认值写进去的 0.06/0.06/0.94/0.94：
 *     那已是用户数据，无法反推意图，不在这里"纠正"）；
 *     没有显式裁边时默认**整幅** 0/0/1/1（Kotlin L1926 的 `floatArrayOf(0f, 0f, 1f, 1f)`）。
 *     ⚠️ 旧实现把默认写成 0.06/0.06/0.94/0.94，导致「打开 → 保存」在无拖动时也
 *     永久裁掉有效画面，属持久化缺陷。
 *   - L1930 `LocalView` + `HapticsGate.enabled` + `performHapticFeedback(VIRTUAL_KEY)`：
 *     Web/iOS 无 `performHapticFeedback` → 走**本仓既有**的原生触觉路径
 *     `useAppHaptics()`（`@capacitor/haptics` 的 `impact({ style: Light })`，见
 *     `ui/components/feedback/Motion.tsx` + E65）。`AppHaptics.perform` 内部同时读
 *     `HapticsGate.enabled`（进程级镜像）与 `MotionContext.hapticsEnabled`
 *     （设置项 `haptics_enabled`），任一关闭即静默 —— 与 Kotlin 的两道闸门一一对应。
 *     ⚠️ 不再用 `navigator.vibrate`：iOS Safari / WKWebView **从不实现** Vibration API，
 *     那条路径在 iPhone 上恒为死代码（E28/E47）。`hapticsEnabled` prop 保留为
 *     **嵌入方的显式抑制**（缺省开，与 `HapticsGate.enabled` 默认 true 一致），
 *     与 `GodPull.tsx` / `GodStarRatingEditable.tsx` 同一约定。
 *   - L1939-1943 的**贴边判定 + 150ms 节流**在 `ComicCropSheet` 里逐行复刻：
 *     `newlyAtEdge` 比较的是「本次钳制后的 raw」与「上一次的 crop」，所以沿边拖动
 *     **只在刚贴上去的那一下**震一次，贴着边继续拖不再重复；节流窗口也是 150ms。
 *     旧实现只看 `cropTouchesEdge(next)`，沿边拖动会每个 pointermove 都震一次。
 *   - L2007–2026 `BoxWithConstraints` + `drawW/drawH` 计算 → CSS：
 *     外层按可见区域 fit，图片 `object-fit: contain`（Kotlin `ContentScale.Fit`），
 *     裁剪层绝对定位在图片绘制矩形上（用 `onLoad` 的 naturalWidth/Height 换算）。
 *   - L2111–2144 `Canvas` 绘制 → 4 块遮罩 div + 边框 div + 2×2 三分线 div +
 *     8 个手柄 div（Compose `drawRect/drawLine/drawCircle` 的 DOM 等价）。
 *     颜色/尺寸常量原样：遮罩 `ReadingPalette.ScrimStrong`、裁剪框 `WarmAccent` 2px、
 *     三分线 `CropGuide` 1px、手柄白 5px + `AccentColor` 3px。
 *   - L2053–2109 `pointerInput` 手势 → Pointer Events（`setPointerCapture` +
 *     `pointermove` 流），命中判定用 `cropHandleFromPoint`（@core/comic）。
 *     ⚠️ Kotlin 只在**命中手柄后进入拖动循环**时调 `onCropChangeWithHaptic`；
 *     空点（active == -1）什么都不做 —— 所以 pointerdown 上**不**触发钳制/触觉。
 *   - L2048–2049 `rememberUpdatedState`（闭包内读最新 crop）→ 拖动过程中直接读
 *     本次 render 的 `crop` 闭包（拖动是单一手势会话，无需跨 render）。
 *   - L2043 `handleR = DesignTokens.SpaceComfortable`（14.dp）→ CSS 侧的 1 CSS px
 *     恰好等于 1 dp，故直接用 14
 *     （命中半径 `14 * 1.6` px，见 @core/comic 的 CROP_HANDLE_RADIUS_PX）。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ACCENT_COLOR,
  CROP_FRAME_HANDLE,
  CROP_HANDLE_RADIUS_PX,
  DEFAULT_CROP,
  applyCropFrameDrag,
  applyCropHandleDrag,
  clampCrop,
  cropHandleOrFrameFromPoint,
  cropInsetsLabel,
  cropTouchesEdge,
  type ComicSheetsConfig,
  type ComicSheetsPageRef,
  type CropHandle,
} from '@core/comic/comicReaderSheets';
import { tr } from '@core/i18n';
// 触觉：本仓唯一原生路径（`@capacitor/haptics`）。不再直调 `navigator.vibrate` ——
// iOS Safari / WKWebView 从不实现 Vibration API，那条路在 iPhone 上是死代码（E28/E47）。
import { useAppHaptics } from '@ui/components/feedback/Motion';
import type { HapticKind } from '@core/glass/motion';

export interface ComicCropLoader {
  loadCropPreview(page: ComicSheetsPageRef): Promise<string | null>;
}

export interface ComicCropSheetProps {
  page: ComicSheetsPageRef | null;
  loader: ComicCropLoader;
  config: ComicSheetsConfig;
  onDismiss: () => void;
  onApply: (l: number, t: number, r: number, b: number) => void;
  /**
   * 嵌入式**显式抑制**（缺省 `true`，与 Android `HapticsGate.enabled` 默认开一致）。
   *
   * 与「设置项总开关」是**两级**关系，都在 `useAppHaptics()` 里生效：
   *   - `MotionContext.hapticsEnabled`（设置项 `haptics_enabled`）—— 全局，`App.tsx`
   *     的 `MotionProvider` 下发；
   *   - 本字段 —— 单点，宿主把裁边面板嵌进不需要触感的场景（预览 / 截图）时传 false。
   *
   * `false` 时**完全不调用** `haptics.perform`，也就不会碰原生后端。
   * ⚠️ 旧实现缺省 `false`（= 默认不震），与 Kotlin 默认开相反，属真实缺陷，已纠正。
   */
  hapticsEnabled?: boolean;
}

/** `HapticFeedbackConstants.VIRTUAL_KEY` 的档位（12ms / amplitude 110 一档）。 */
const CROP_EDGE_HAPTIC: HapticKind = 'LIGHT';

/**
 * Kotlin L1942 `now - lastEdgeHaptic > 150L` —— 贴边触觉的最小间隔。
 *
 * 与 `newlyAtEdge` 是**两重**去重：`newlyAtEdge` 保证贴着边继续拖不再触发，
 * 这个窗口兜住「快速来回擦边」（拖出去再贴回来）时的连击感。
 */
const CROP_EDGE_HAPTIC_INTERVAL_MS = 150;

/**
 * Kotlin L1939-1940
 * ```
 * val newlyAtEdge = (raw[0] == 0f && crop[0] != 0f) || (raw[1] == 0f && crop[1] != 0f) ||
 *     (raw[2] == 1f && crop[2] != 1f) || (raw[3] == 1f && crop[3] != 1f)
 * ```
 * 逐条同序：**本次**钳制后的边贴到 0/1，而**上一次** crop 对应的那条边还没贴到。
 *
 * 与 `cropTouchesEdge(next)` 的区别（旧实现用错了这个）：后者是「当前是否贴边」的
 * 静态判定，沿边拖动每帧都为 true → 每个 pointermove 都震。Kotlin 要的是**跃变**。
 */
function cropNewlyTouchesEdge(
  next: readonly number[],
  previous: readonly number[],
): boolean {
  return (
    ((next[0] ?? 0) === 0 && (previous[0] ?? 0) !== 0) ||
    ((next[1] ?? 0) === 0 && (previous[1] ?? 0) !== 0) ||
    ((next[2] ?? 1) === 1 && (previous[2] ?? 1) !== 1) ||
    ((next[3] ?? 1) === 1 && (previous[3] ?? 1) !== 1)
  );
}

/** 供测试与文件头对照使用（Kotlin 1942 的窗口）。 */
export const CROP_EDGE_HAPTIC_WINDOW_MS = CROP_EDGE_HAPTIC_INTERVAL_MS;

/**
 * Kotlin `android.os.SystemClock.uptimeMillis()` 的等价物。
 *
 * `Date.now()` 会被系统校时拨动（用户改时间 / NTP 回拨）→ 差值可能为负，
 * `now - last > 150` 会在回拨后恒为 false，触觉静默。
 * `performance.now()` 是单调时钟（与 uptime 同为「自某个原点起的毫秒数」），
 * 宿主没有 `performance` 时退回 `Date.now()`（此时差值只在极端情况下失真，
 * 但触觉本身是可选反馈，不值得为它引入依赖）。
 */
function nowMs(): number {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    return performance.now();
  }
  return Date.now();
}

/** Kotlin 1925–1926：`config.manualCrop?.let { floatArrayOf(it[0],…) } ?: floatArrayOf(0f,0f,1f,1f)` */
function initialCrop(manualCrop: readonly number[] | null): readonly number[] {
  if (manualCrop !== null && manualCrop.length === 4) {
    return [
      manualCrop[0] ?? 0,
      manualCrop[1] ?? 0,
      manualCrop[2] ?? 1,
      manualCrop[3] ?? 1,
    ];
  }
  return [...DEFAULT_CROP];
}

/* ── 图片 + 裁剪画布（Kotlin 1975–1984 / 1996–2034 / 2036–2146） ── */

function CropStage(props: {
  src: string | null;
  crop: readonly number[];
  onCropChange: (raw: readonly number[]) => void;
}) {
  const [ratio, setRatio] = useState<number | null>(null);
  const frameRef = useRef<HTMLDivElement | null>(null);
  const [box, setBox] = useState<{ w: number; h: number } | null>(null);

  // Kotlin 2010–2016：按图片内在比例 fit 到可用区域（drawW/drawH）
  const measure = useCallback(() => {
    const el = frameRef.current;
    if (el === null) return;
    setBox({ w: el.clientWidth, h: el.clientHeight });
  }, []);

  useEffect(() => {
    measure();
    if (typeof window === 'undefined') return;
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [measure]);

  const draw =
    box !== null && ratio !== null && ratio > 0
      ? box.w / box.h > ratio
        ? { w: box.h * ratio, h: box.h }
        : { w: box.w, h: box.w / ratio }
      : null;

  const dragRef = useRef<{ handle: CropHandle | typeof CROP_FRAME_HANDLE; pointerId: number; lastX: number; lastY: number } | null>(null);

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (draw === null || box === null) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const rect = e.currentTarget.getBoundingClientRect();
    // 命中判定基于「上一次调整后」的最新框位置（Kotlin L2059-2074：角 → 边 → 框内）
    const handle = cropHandleOrFrameFromPoint(
      props.crop,
      rect.width,
      rect.height,
      e.clientX - rect.left,
      e.clientY - rect.top,
    );
    if (handle === -1) return;
    dragRef.current = {
      handle,
      pointerId: e.pointerId,
      lastX: e.clientX,
      lastY: e.clientY,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (drag === null || draw === null || box === null) return;
    if (e.pointerId !== drag.pointerId) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (drag.handle === CROP_FRAME_HANDLE) {
      // ── Kotlin L2097-2102：框内平移 ──
      // 基准是**逐次增量**（`ch.position - ch.previousPosition`），不是「起点到当前」，
      // 所以这里记上一次的客户端坐标；归一化后再交给 core 夹紧。
      const dx = (e.clientX - drag.lastX) / Math.max(rect.width, 1);
      const dy = (e.clientY - drag.lastY) / Math.max(rect.height, 1);
      drag.lastX = e.clientX;
      drag.lastY = e.clientY;
      if (dx === 0 && dy === 0) return;
      props.onCropChange(applyCropFrameDrag(props.crop, dx, dy));
      return;
    }
    const px = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    const py = Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height));
    // 派生基准 = 最新 crop（连续交替拖动四边互不回退）
    props.onCropChange(applyCropHandleDrag(props.crop, drag.handle, px, py));
  };

  const endDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    dragRef.current = null;
    if (drag !== null && e.currentTarget.hasPointerCapture(drag.pointerId)) {
      e.currentTarget.releasePointerCapture(drag.pointerId);
    }
  };

  if (props.src === null) {
    // Kotlin 2028–2031：未出图时显示追光点（ChasingDots 36dp）
    return (
      <div className="cmcs-cropstage cmcs-cropstage--loading">
        <span className="cmcs-chasing" aria-hidden="true">
          {Array.from({ length: 6 }, (_unused, i) => (
            <span
              key={i}
              className="cmcs-chasing__dot"
              style={{
                width: 36 * 0.25,
                height: 36 * 0.25,
                background: 'var(--cmcs-mint)',
                animationDelay: `${i * 100}ms`,
              }}
            />
          ))}
        </span>
      </div>
    );
  }

  return (
    <div className="cmcs-cropstage">
      <div className="cmcs-cropstage__box" ref={frameRef}>
        <img
          className="cmcs-cropstage__img"
          src={props.src}
          alt=""
          onLoad={(e) => {
            const img = e.currentTarget;
            if (img.naturalHeight > 0) setRatio(img.naturalWidth / img.naturalHeight);
          }}
          onError={(e) => {
            e.currentTarget.style.display = 'none';
          }}
        />
        {draw !== null ? (
          <CropOverlay
            width={draw.w}
            height={draw.h}
            crop={props.crop}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
          />
        ) : null}
      </div>
    </div>
  );
}

/* ── CropCanvas 的 DOM 等价（Kotlin 2111–2144 `Canvas(Modifier.fillMaxSize())`） ── */

function CropOverlay(props: {
  width: number;
  height: number;
  crop: readonly number[];
  onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => void;
  onPointerMove: (e: React.PointerEvent<HTMLDivElement>) => void;
  onPointerUp: (e: React.PointerEvent<HTMLDivElement>) => void;
  onPointerCancel: (e: React.PointerEvent<HTMLDivElement>) => void;
}) {
  const c = props.crop;
  const x0 = (c[0] ?? 0) * props.width;
  const y0 = (c[1] ?? 0) * props.height;
  const x1 = (c[2] ?? 1) * props.width;
  const y1 = (c[3] ?? 1) * props.height;

  const handles: ReadonlyArray<readonly [number, number]> = [
    [x0, y0],
    [x1, y0],
    [x0, y1],
    [x1, y1],
    [(x0 + x1) / 2, y0],
    [(x0 + x1) / 2, y1],
    [x0, (y0 + y1) / 2],
    [x1, (y0 + y1) / 2],
  ];

  return (
    <div
      className="cmcs-cropcanvas"
      style={{ width: props.width, height: props.height }}
      onPointerDown={props.onPointerDown}
      onPointerMove={props.onPointerMove}
      onPointerUp={props.onPointerUp}
      onPointerCancel={props.onPointerCancel}
      role="application"
      /* Kotlin 2052 `.semantics { contentDescription = tr("裁剪选区") }` —— 这一句是**过 tr()**
       * 的词条（`Strings.kt:910` 有 "Crop selection"），旧实现写死了「裁剪区域」：
       * 既不是词表里的 key（英文界面永远中文），也不是 Kotlin 原文。 */
      aria-label={tr('裁剪选区')}
    >
      {/* 外部半透明遮罩（4 块，Kotlin 2117–2121） */}
      <div className="cmcs-cropdim" style={{ left: 0, top: 0, width: props.width, height: y0 }} />
      <div
        className="cmcs-cropdim"
        style={{ left: 0, top: y1, width: props.width, height: Math.max(0, props.height - y1) }}
      />
      <div className="cmcs-cropdim" style={{ left: 0, top: y0, width: x0, height: Math.max(0, y1 - y0) }} />
      <div
        className="cmcs-cropdim"
        style={{ left: x1, top: y0, width: Math.max(0, props.width - x1), height: Math.max(0, y1 - y0) }}
      />
      {/* 裁剪框（Kotlin 2123–2127） */}
      <div
        className="cmcs-cropframe"
        style={{ left: x0, top: y0, width: Math.max(0, x1 - x0), height: Math.max(0, y1 - y0) }}
      />
      {/* 三分线（Kotlin 2129–2134，1..2） */}
      {[1, 2].map((i) => {
        const gx = x0 + ((x1 - x0) * i) / 3;
        const gy = y0 + ((y1 - y0) * i) / 3;
        return (
          <div key={i} className="cmcs-cropgrid">
            <div className="cmcs-cropgrid__v" style={{ left: gx, top: y0, height: Math.max(0, y1 - y0) }} />
            <div className="cmcs-cropgrid__h" style={{ top: gy, left: x0, width: Math.max(0, x1 - x0) }} />
          </div>
        );
      })}
      {/* 手柄（Kotlin 2136–2143） */}
      {handles.map((p, i) => (
        <span
          key={i}
          className="cmcs-crophandle"
          style={{ left: p[0], top: p[1] }}
          /* `data-touch="edge"` 是纯视觉提示（Kotlin 无此属性，本仓也没有 CSS 规则
             消费它，仅作为可测的贴边标记）。它描述的是**裁剪框状态**，不该跟触觉
             开关联动 —— 旧实现用 `props.hapticsEnabled && …` 让「关掉触控反馈」顺带
             抹掉了这个视觉标记，属于把两件事混在一起。 */
          data-touch={cropTouchesEdge(props.crop) ? 'edge' : undefined}
        >
          <span className="cmcs-crophandle__outer" />
          <span className="cmcs-crophandle__inner" style={{ background: ACCENT_COLOR }} />
        </span>
      ))}
    </div>
  );
}

export function ComicCropSheet(props: ComicCropSheetProps) {
  // Kotlin L1915 `if (page == null) return` 的同位语句（提前到 hook 之后，见文件尾）
  const page = props.page;
  const pageKey = page?.id ?? '';
  // Kotlin 1916–1922 `rememberAsyncState<Bitmap?>(null, page.id)`：以 page.id 为失效键，
  // 「重置为加载中」由 key 不匹配在渲染期推导（不在 effect 里同步 setState）。
  const [result, setResult] = useState<{ key: string; url: string | null }>({
    key: pageKey,
    url: null,
  });

  // Kotlin 1923–1927
  //   `var crop by remember(config.manualCrop) { manualCrop?.let{…} ?: floatArrayOf(0f,0f,1f,1f) }`
  // 「key 变了就重新取初值」。React 官方等价写法：把 key 一起存进 state，
  // 渲染期比对 key，不一致就用新初值覆盖（不在 effect 里 setState）。
  // 已保存的 manualCrop 一律原样沿用（含历史 0.06 值：那是用户数据，不做推断性改写）。
  const manualCrop = props.config.manualCrop;
  const manualCropKey = manualCrop === null ? 'none' : manualCrop.join(',');
  const [cropBox, setCropBox] = useState<{ key: string; crop: readonly number[] }>(() => ({
    key: manualCropKey,
    crop: initialCrop(manualCrop),
  }));
  const crop = cropBox.key === manualCropKey ? cropBox.crop : initialCrop(manualCrop);
  // Kotlin 1923 `mutableStateOf(...)` / L1948 `crop = raw.copyOf()` 的唯一写入口
  const setCrop = useCallback(
    (next: readonly number[]) => setCropBox({ key: manualCropKey, crop: next }),
    [manualCropKey],
  );

  // 触觉开关（Kotlin L1944 `HapticsGate.enabled`）：两级关系见 prop 注释，
  // 全局设置项与进程级镜像由 `AppHaptics.perform` 内部读，这里只管**嵌入方的显式抑制**。
  const hapticsSuppressed = props.hapticsEnabled === false;
  const haptics = useAppHaptics();

  /**
   * Kotlin L1931 `var lastEdgeHaptic by remember { mutableStateOf(0L) }`。
   *
   * 用 ref 而不是 state：它只参与 `now - last > 150ms` 的判定，不驱动渲染，
   * 写成 state 会让每个 pointermove 多一次无用重渲染（Kotlin 侧那是一次
   * `mutableStateOf` 写入，但 Compose 的快照合并与 React 的重渲染代价不同）。
   */
  const lastEdgeHapticRef = useRef(0);

  /**
   * Kotlin L1923-1928 / L1948 的 `crop` 在 lambda 里是**实时**读取的
   * （`remember` 的 `MutableState`，闭包每次拿到最新值）。React 的函数组件里
   * `useCallback` 会固化捕获的 `crop`，所以另存一份 ref —— 否则「上一次 crop」
   * 永远是拖动开始那一帧的值，`newlyAtEdge` 恒为 true（正是旧实现每帧都震的根因）。
   */
  const cropRef = useRef(crop);
  useEffect(() => {
    cropRef.current = crop;
  }, [crop]);

  useEffect(() => {
    if (page === null) return;
    let cancelled = false;
    void props.loader.loadCropPreview(page).then((url) => {
      if (cancelled) return;
      setResult({ key: page.id, url });
    });
    return () => {
      cancelled = true;
    };
  }, [page, props.loader]);

  const src = result.key === pageKey ? result.url : null;

  // Kotlin L1933-1949（`onCropChangeWithHaptic`）：最小 5% 钳制 + **跃变**贴边触觉
  const onCropChange = useCallback(
    (raw: readonly number[]) => {
      const next = clampCrop(raw);
      const previous = cropRef.current;
      // Kotlin L1939-1940：只有「这次刚贴上去」才算，沿边继续拖不再重复
      if (cropNewlyTouchesEdge(next, previous)) {
        const now = nowMs();
        // Kotlin L1942：150ms 节流（防「拖出去又贴回来」的连击）
        if (now - lastEdgeHapticRef.current > CROP_EDGE_HAPTIC_INTERVAL_MS) {
          lastEdgeHapticRef.current = now;
          // Kotlin L1944-1946：`HapticsGate.enabled` + `performHapticFeedback(VIRTUAL_KEY)`
          // → 原生 `impact(Light)`；两道全局闸门在 `AppHaptics.perform` 内部。
          if (!hapticsSuppressed) haptics.perform(CROP_EDGE_HAPTIC);
        }
      }
      cropRef.current = next;
      setCrop(next);
    },
    [haptics, hapticsSuppressed, setCrop],
  );

  // Kotlin 1915 `if (page == null) return`
  if (page === null) return null;

  return (
    <div className="cmcs-cropsheet" role="dialog" aria-modal="true" aria-label={tr('手动裁边')}>
      <div className="cmcs-cropsheet__head">
        <span className="cmcs-cropsheet__title">{tr('手动裁边')}</span>
        <div className="cmcs-cropsheet__spacer" />
        <button
          type="button"
          className="cmcs-cropsheet__btn"
          /* Kotlin 1964–1965 `crop = floatArrayOf(0f, 0f, 1f, 1f)` —— 重置回整幅 */
          onClick={() => setCrop([...DEFAULT_CROP])}
        >
          {tr('重置')}
        </button>
        <button type="button" className="cmcs-cropsheet__btn" onClick={props.onDismiss}>
          {tr('取消')}
        </button>
        <button
          type="button"
          className="cmcs-cropsheet__btn cmcs-cropsheet__btn--primary"
          onClick={() => props.onApply(crop[0] ?? 0, crop[1] ?? 0, crop[2] ?? 1, crop[3] ?? 1)}
        >
          {tr('保存')}
        </button>
      </div>
      {/*
       * Kotlin `ComicReaderSheets.kt:1972`
       *   `Text(tr("拖动角与边调整范围，拖动框内移动选区。"), color = TextSecondary,
       *         fontSize = DesignTokens.TypeCaptionSmall)`
       * —— 词表 key 与 `src/core/i18n/strings.ts` 的 EN 对（"Drag a corner or edge to resize,
       * drag inside to move the selection."）都在；中文原样作 key，英文界面走 `tr()`。
       *
       * 旧串「拖动四角调整裁剪区域（不修改原文件）」是本仓自造的：既**没有**包 `tr()`
       * （英文界面下恒为中文），又漏掉「拖动框内移动选区」这条**本文件已实现**的操作
       * （见下方 `CROP_FRAME_HANDLE` 分支 / `applyCropFrameDrag`）。
       * 两条门禁测试（`tests/unit/comicChapterCardAndCropParity.test.ts`、
       * `tests/unit/comicSheetsWiring.test.tsx`）当年把旧串写成**反向**断言，
       * 正好把它钉在原地；现已反转为「断言 Kotlin 原文 + 显式禁止旧串」。
       */}
      <span className="cmcs-cropsheet__hint">{tr('拖动角与边调整范围，拖动框内移动选区。')}</span>

      <div className="cmcs-cropsheet__gap12" />
      <CropStage src={src} crop={crop} onCropChange={onCropChange} />
      <div className="cmcs-cropsheet__gap8" />
      <span className="cmcs-cropsheet__readout">{cropInsetsLabel(crop)}</span>
    </div>
  );
}

/** 句柄半径（导出便于测试对齐 Kotlin 2043 `val handleR = DesignTokens.SpaceComfortable`） */
export const CMCS_CROP_HANDLE_RADIUS = CROP_HANDLE_RADIUS_PX;
