/**
 * ComicSettingsImageTab.tsx — 设置面板 Tab 2「图像（裁边/拆分/旋转/增强/滤镜）」。
 *
 * Kotlin 行号映射（`ComicReaderSheets.kt`）：
 *   - 769–916  ImageTab
 *   - 783–821  「裁边」
 *   - 823–835  「大图拆分」
 *   - 837–864  「旋转」
 *   - 866–881  「画质增强」
 *   - 883–915  「滤镜」
 *   - 918–930  ActionChip（→ `comicSheetParts.tsx`）
 *   - 932–974  FilterPreview
 *
 * 适配与跳过：
 *   - L936–956 `produceState` + `ComicImagePipeline.Geometry/Toning` + Bitmap：
 *     预览改为 `loader.loadPreview(page, config)` 返回 URL，用 `<img>` 渲染，
 *     `onError` 回落追光点（Adaptation #6）。几何/色调参数由 loader 侧从 config 派生。
 *   - L937 `previewKey = "${page.id}|${config.imagePipelineFingerprint()}"` → `useEffect`
 *     依赖 `[page?.id, config]`（fingerprint 的字段已全部在 config 里，等价失效键）。
 *   - L970 `contentScale = ContentScale.Crop` → `object-fit: cover`。
 *   - L963–964 `width(64.dp).aspectRatio(0.7f)` → CSS `width:64px; aspect-ratio:0.7`。
 *   - L816–820 `manualCrop != null` 时显示「清除手动裁边」→ 同条件渲染 TextButton。
 *   - L843–862 旋转本页 / 临时合页 → `pageRotationFor` / `toggleMergeAnchor`（@core/comic）。
 *   - L907–914 `重置全部滤镜` → `FILTER_RESET_PATCH`（@core/comic）。
 *
 * 与 Kotlin 的**有意分歧**（画质增强）：
 *   - `MANGAJANAI_FULL`：JS 侧没有推理会话，但断言它「不可用」是**错的**。完整档由
 *     原生插件 `ReaderMangaModels` 执行（`enhanceMangaJaNaiFull`），是否可用只由原生
 *     只读快照 `mangaJaNaiFullAvailable()`（`mangaJaNaiFullStatus()` 的 pin 校验结论）
 *     决定。就绪 ⇒ 可选、显示强度；未就绪 ⇒ 点选不写 config（Android 存下的枚举/预设
 *     原样保留）、卡片明示「增强不可用 · 已保留原图」，并给出**显式**安装动作
 *     `prepareMangaJaNaiFull()`（下载 → 原生校验 → 原子提交，UI 点一次才发生）。
 *     探测失败 / 桥缺失 / 形状漂移一律按未就绪处理，绝不在没有原生证据时声称可用。
 *   - `MANGAJANAI`（手机档）：同一个订阅形状（`mangaJaNaiMobileAvailable` /
 *     `subscribe…` / `refresh…`）。面板**订阅**真实就绪状态：就绪时才可选中并显示强度，
 *     未就绪时与 FULL 同样拒绝并明示不可用。
 *   - 其余档位（关闭/锐化/线条/超分 + 全部滤镜）行为不变。
 */
import { useEffect, useState, useSyncExternalStore } from 'react';
import {
  mangaJaNaiFullAvailable,
  mangaJaNaiMobileAvailable,
  prepareMangaJaNaiFull,
  refreshMangaJaNaiFullAvailability,
  refreshMangaJaNaiMobileAvailability,
  subscribeMangaJaNaiFullAvailability,
  subscribeMangaJaNaiMobileAvailability,
} from '@platform/ios-native/mangaJaNaiNative';
import {
  CROP_MODE_SEGMENT,
  BOOK_ROTATION_SEGMENT,
  ENHANCE_SEGMENT,
  FILTER_RESET_PATCH,
  cropModeByIndex,
  cropModeIndex,
  enhanceModeByIndex,
  enhanceOption,
  enhanceSegmentIndexOf,
  formatDegrees,
  formatGamma,
  formatInt,
  formatSplitPosition,
  imagePipelineFingerprint,
  mergeAnchorLabel,
  nextPageRotation,
  normalizeBookRotation,
  pageRotationFor,
  toggleMergeAnchor,
  type ComicEnhanceMode,
  type ComicSheetsBookState,
  type ComicSheetsConfig,
  type ComicSheetsPageRef,
} from '@core/comic/comicReaderSheets';
import { tr } from '@core/i18n';
import type { ComicPreviewLoader } from './ComicSettingsSheet';
import {
  ActionChip,
  ChasingDots,
  PanelSectionCard,
  SegmentRow,
  SliderRow,
  SwitchRow,
} from './comicSheetParts';
import { ComicIcon } from './ComicIcon';

/**
 * 完整版（`MANGAJANAI_FULL`）在当前运行时是否具备推理会话。
 *
 * 语义已变：iOS **有**完整档的原生执行路径（`ReaderMangaModels.enhanceMangaJaNaiFull`，
 * `runMobileMangaJaNaiJob` 的 `mode === 'MANGAJANAI_FULL'` 分支）。可用性只由原生只读
 * 快照 `mangaJaNaiFullAvailable()` 决定 —— 即 `mangaJaNaiFullStatus()` 对在位
 * `Documents/mangajanai/full/full.onnx` 的 size + SHA-256 结论。没有任何 JS 侧常量可以
 * 代表它，因此这里保留的常量只描述**手机档**之外的历史事实：它不再被本文件的生产
 * 判定读取（见 `isEnhanceModeUnsupported`）。
 *
 * @deprecated 只保留给旧测试的断言；生产判定请用
 *   `isEnhanceModeUnsupported(mode, mobileAvailable, fullAvailable)`。
 */
export const MANGA_JANAI_ENGINE_AVAILABLE = false;

/**
 * `mode` 是否属于当前运行时无法执行的增强档。
 *
 * `mobileAvailable` / `fullAvailable` 必须由调用方从各自的原生快照读出后传入 ——
 * 本函数保持纯函数（不读模块状态、不发探针），便于测试与阅读器复用同一判定。
 *
 * 两档都**默认不可用**：调用方漏传（或快照尚未探测出结果）时得出 `true`，
 * 于是面板与加载占位走「增强不可用 · 已保留原图」，而不是在缺证据时假装可用。
 */
export function isEnhanceModeUnsupported(
  mode: ComicEnhanceMode,
  mobileAvailable: boolean = mangaJaNaiMobileAvailable(),
  fullAvailable: boolean = mangaJaNaiFullAvailable(),
): boolean {
  if (mode === 'MANGAJANAI_FULL') return !fullAvailable;
  if (mode === 'MANGAJANAI') return !mobileAvailable;
  return false;
}

/**
 * 订阅原生手机档增强的就绪状态，并在挂载时主动核对一次。
 *
 * 探测永远 resolve；失败即"不可用"。`refresh()` 只在挂载时触发，避免每次渲染都打桥。
 */
export function useMangaJaNaiMobileAvailable(): boolean {
  const available = useSyncExternalStore(
    subscribeMangaJaNaiMobileAvailability,
    mangaJaNaiMobileAvailable,
    () => false,
  );
  useEffect(() => {
    void refreshMangaJaNaiMobileAvailability().catch(() => false);
  }, []);
  return available;
}

/**
 * 订阅原生完整档增强的就绪状态，并在挂载时主动核对一次。
 *
 * 与手机档同一形状：`mangaJaNaiFullStatus()` 只做只读 pin 校验（不建目录、不下载、
 * 不碰会话），所以一次面板打开不会触发 67 MB 的下载 —— 安装是用户的显式动作。
 * 服务端渲染/首帧取 `false`（`useSyncExternalStore` 的 `getServerSnapshot`），
 * 探测失败同样停在 `false`，绝不会因为"还没问到"就报可用。
 */
export function useMangaJaNaiFullAvailable(): boolean {
  const available = useSyncExternalStore(
    subscribeMangaJaNaiFullAvailability,
    mangaJaNaiFullAvailable,
    () => false,
  );
  useEffect(() => {
    void refreshMangaJaNaiFullAvailability().catch(() => false);
  }, []);
  return available;
}

/**
 * 完整档权重的安装状态（面板内的一次显式动作）。
 *
 * 不用 effect 回写：`idle` 之外的三态只由点击处理器与 Promise 回调推进，
 * 就绪快照本身仍是 `useSyncExternalStore` 的派生读。
 */
type FullModelPrepareState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'preparing' }
  | { readonly kind: 'failed'; readonly reason: string };

/** 把任意抛出翻译成一行可读的原因（`Error` 之外一律 `String()`，不吞信息）。 */
function prepareFailureReason(error: unknown): string {
  if (error instanceof Error && error.message !== '') return error.message;
  return String(error);
}

export interface ImageTabProps {
  config: ComicSheetsConfig;
  update: (mutate: (current: ComicSheetsConfig) => ComicSheetsConfig) => void;
  onOpenCrop: () => void;
  pages: readonly ComicSheetsPageRef[];
  loader: ComicPreviewLoader;
  currentRawPage: number;
  bookState: ComicSheetsBookState;
  onBookStateChange: (next: ComicSheetsBookState) => void;
}

/* ── FilterPreview（Kotlin 932–974） ── */

function FilterPreview(props: {
  page: ComicSheetsPageRef | undefined;
  loader: ComicPreviewLoader;
  config: ComicSheetsConfig;
}) {
  const { page, loader, config } = props;
  // Kotlin 936：`val previewKey = "${page.id}|${config.imagePipelineFingerprint()}"`
  const previewKey = `${page?.id ?? ''}|${imagePipelineFingerprint(config)}`;
  const [result, setResult] = useState<{ key: string; url: string | null }>({
    key: previewKey,
    url: null,
  });
  const [brokenKey, setBrokenKey] = useState<string | null>(null);

  // Kotlin 937–956 `produceState<Bitmap?>(null, previewKey) { … }`
  // 「重置为加载中」不在 effect 里同步 setState（避开 React 19 级联渲染），
  // 而是由 key 不匹配在渲染期推导——语义与 `produceState(null, previewKey)` 相同。
  //
  // 依赖说明：Kotlin 只以 `previewKey`（= `page.id|fingerprint`）为 key，
  // 而 `loadPreview` 需要整个 `config`。这里把 `config` 一并列为依赖：
  // `imagePipelineFingerprint` 覆盖了预览位图的全部字段，所以对**有损**字段
  // （亮度/裁边/旋转/…）两者完全等价；唯一多出来的副作用是 `splitReverse`
  // 这类不影响位图的开关被拨动时会多取一次预览图（结果相同，不会显示错图）。
  // 不使用 eslint 消音（REVIEW_PROTOCOL 硬规则 5）。
  useEffect(() => {
    if (page === undefined) return;
    let cancelled = false;
    void loader.loadPreview(page, config).then((url) => {
      if (cancelled) return;
      setResult({ key: previewKey, url });
    });
    return () => {
      cancelled = true;
    };
  }, [page, loader, previewKey, config]);

  const url = result.key === previewKey ? result.url : null;
  const broken = brokenKey === previewKey || url === null;

  // Kotlin L1127 `if (page == null) return` —— 没有页时**什么都不渲染**。
  // 少了这一行，面板上会留一个永远转的 ChasingDots 空框：effect 里已 early-return，
  // 于是那个 spinner 永远等不到图。
  if (page === undefined) return null;

  return (
    <div className="cmcs-filterpreview">
      <div className="cmcs-filterpreview__frame">
        {url !== null && !broken ? (
          <img
            className="cmcs-filterpreview__img"
            src={url}
            alt=""
            onError={() => setBrokenKey(previewKey)}
          />
        ) : (
          <ChasingDots size={18} color="var(--cmcs-mint)" />
        )}
      </div>
    </div>
  );
}

export function ImageTab(props: ImageTabProps) {
  const { config, update, pages, loader, currentRawPage, bookState, onBookStateChange } = props;
  const pageRef = pages[currentRawPage];
  // Kotlin 872 `ComicEnhanceMode.entries[config.enhanceMode.ordinal]`
  const enh = enhanceOption(config.enhanceMode);

  /**
   * 被拒绝的 MangaJaNai 选择（用户刚点过、但运行时没有引擎）。
   *
   * 保存的枚举值**不写**：Android 侧存下的 `MANGAJANAI` / `MANGAJANAI_FULL` 原样保留
   * （换到有引擎的运行时后依旧生效），这里只是不再让面板假装它能增强。
   */
  const [rejectedMode, setRejectedMode] = useState<ComicEnhanceMode | null>(null);
  /** 原生手机档增强的真实就绪状态（未就绪 ⇒ 点选被拒绝，与 FULL 同等待遇）。 */
  const mobileAvailable = useMangaJaNaiMobileAvailable();
  /** 原生完整档增强的真实就绪状态（`full.onnx` 通过 pin 校验才算就绪）。 */
  const fullAvailable = useMangaJaNaiFullAvailable();
  /** 本地判定：读取同一份快照，保证与订阅值一致。 */
  const unsupported = (mode: ComicEnhanceMode): boolean =>
    isEnhanceModeUnsupported(mode, mobileAvailable, fullAvailable);

  /**
   * 需要向用户说明「引擎不可用」的那一档：刚被拒绝的 > 已保存但跑不起来的。
   *
   * 就绪状态在面板打开后翻转（模型装好 → 原生回 true）时，过期的拒绝在读取处
   * 失效即可，不再用 effect 回写 state：同步 `setState` 会触发级联渲染
   * （`react-hooks/set-state-in-effect`），而这里纯粹是派生。不写 config ——
   * 用户的选择仍由自己再点一次。
   */
  const rejectedUnsupported =
    rejectedMode !== null && unsupported(rejectedMode) ? rejectedMode : null;
  const unavailableMode: ComicEnhanceMode | null =
    rejectedUnsupported ?? (unsupported(config.enhanceMode) ? config.enhanceMode : null);

  /**
   * 完整档的安装动作状态：只在用户点「下载模型」后由回调推进，不在 effect 里写。
   * 安装成功后原生 `commit` 的结论会经 `confirm(true)` 推给订阅，快照自行翻转，
   * 这里只需回到 `idle`。
   */
  const [fullPrepare, setFullPrepare] = useState<FullModelPrepareState>({ kind: 'idle' });
  const startFullPrepare = (): void => {
    setFullPrepare({ kind: 'preparing' });
    void prepareMangaJaNaiFull()
      .then(() => {
        setFullPrepare({ kind: 'idle' });
      })
      .catch((error: unknown) => {
        // 失败不改写就绪快照（`prepareMangaJaNaiFull` 已把它对齐到原生真相）；
        // 已有的已验证文件可能完好，重试就能成功。
        setFullPrepare({ kind: 'failed', reason: prepareFailureReason(error) });
      });
  };

  return (
    <>
      {/* L783–821 裁边 */}
      <PanelSectionCard title={tr('裁边')} icon="Crop">
        <SegmentRow
          title={tr('自动裁边')}
          options={CROP_MODE_SEGMENT}
          selected={cropModeIndex(config.cropMode)}
          onSelect={(i) => update((c) => ({ ...c, cropMode: cropModeByIndex(i) }))}
        />
        <div className="cmcs-padtop6">
          <button type="button" className="cmcs-navrow" onClick={props.onOpenCrop}>
            <span className="cmcs-navrow__label">
              {config.manualCrop != null ? tr('手动裁边 · 已设置') : tr('手动裁边')}
            </span>
            <span className="cmcs-navrow__chev" aria-hidden="true">
              <ComicIcon name="ChevronRight" size={16} />
            </span>
          </button>
        </div>
        {config.manualCrop != null ? (
          <button
            type="button"
            className="cmcs-textbtn"
            onClick={() => update((c) => ({ ...c, manualCrop: null }))}
          >
            {tr('清除手动裁边')}
          </button>
        ) : null}
      </PanelSectionCard>

      {/* L823–835 大图拆分 */}
      <PanelSectionCard title={tr('大图拆分')} icon="VerticalSplit">
        <SwitchRow
          title={tr('宽页自动拆分')}
          subtitle="跨页扫描图拆为左右两页"
          checked={config.splitWide}
          onChange={(v) => update((c) => ({ ...c, splitWide: v }))}
        />
        <SwitchRow
          title={tr('拆分左右反转')}
          checked={config.splitReverse}
          onChange={(v) => update((c) => ({ ...c, splitReverse: v }))}
        />
        <SliderRow
          title={tr('拆分位置')}
          value={config.splitPosition}
          range={[0.3, 0.7]}
          format={formatSplitPosition}
          onChange={(v) => update((c) => ({ ...c, splitPosition: v }))}
        />
      </PanelSectionCard>

      {/* L837–864 旋转 */}
      <PanelSectionCard title={tr('旋转')} icon="RotateRight">
        <SegmentRow
          title={tr('整本旋转')}
          options={BOOK_ROTATION_SEGMENT}
          selected={normalizeBookRotation(config.bookRotation)}
          onSelect={(deg) => update((c) => ({ ...c, bookRotation: deg }))}
        />
        <div className="cmcs-actionrow">
          <RotatePageChip
            pageId={pageRef === undefined ? null : pageRef.id}
            bookState={bookState}
            onBookStateChange={onBookStateChange}
          />
          <ActionChip
            text={mergeAnchorLabel(bookState.mergeAnchors, currentRawPage)}
            onClick={() =>
              onBookStateChange({
                ...bookState,
                mergeAnchors: toggleMergeAnchor(bookState.mergeAnchors, currentRawPage),
              })
            }
          />
        </div>
      </PanelSectionCard>

      {/* L866–881 画质增强 */}
      <PanelSectionCard title={tr('画质增强')} icon="AutoAwesome">
        <SegmentRow
          title={tr('增强引擎')}
          options={ENHANCE_SEGMENT}
          selected={enhanceSegmentIndexOf(config.enhanceMode)}
          onSelect={(i) => {
            const next = enhanceModeByIndex(i);
            // 运行时跑不起来（完整档未安装 / 手机档未就绪）：不写 config（保存的 Android
            // 枚举不动），只把「这一档跑不起来」讲清楚，避免用户以为页面被增强过。
            if (unsupported(next)) {
              setRejectedMode(next);
              return;
            }
            setRejectedMode(null);
            update((c) => ({ ...c, enhanceMode: next }));
          }}
        />
        {unavailableMode !== null ? (
          // 明确的「跑不起来 + 显示原图」：替换掉该档平时的描述，绝不用
          // 「轻量修复 / 完整版」的卖点文案暗示页面真被增强过。
          // 文案复用 Kotlin 已有的词条（含英文），不新增词表条目。
          <span className="cmcs-desc" role="status">
            {tr('增强不可用 · 已保留原图')}
          </span>
        ) : enh.mode !== 'OFF' ? (
          <span className="cmcs-desc">{enh.desc}</span>
        ) : null}
        {/*
         * 完整档未就绪时的**显式**安装动作：只有用户点这一下才会下载 67 MB 权重
         * （`prepareMangaJaNaiFull` → 流式下载 → 原生 pin 校验 + 原子提交）。
         * 就绪探测本身从不触发传输 —— 这也是它只读 `mangaJaNaiFullStatus()` 的原因。
         * 手机档没有安装动作（它的模型由别的入口管理），所以这里只认 FULL。
         */}
        {unavailableMode === 'MANGAJANAI_FULL' ? (
          <div className="cmcs-download">
            {fullPrepare.kind === 'preparing' ? (
              <span className="cmcs-download__text" role="status">
                {tr('完整模型首次下载…')}
              </span>
            ) : (
              <button type="button" className="cmcs-chiprow" onClick={startFullPrepare}>
                <span className="cmcs-chiprow__icon" aria-hidden="true">
                  <ComicIcon name="Download" size={16} />
                </span>
                <span className="cmcs-chiprow__gap8" />
                <span className="cmcs-chiprow__label">
                  {fullPrepare.kind === 'failed' ? tr('重试下载') : tr('下载模型')}
                </span>
              </button>
            )}
            {fullPrepare.kind === 'failed' ? (
              <>
                <div className="cmcs-download__gap6" />
                <span className="cmcs-download__error" role="alert">
                  {fullPrepare.reason}
                </span>
              </>
            ) : null}
          </div>
        ) : null}
        {enh.mode !== 'OFF' && unavailableMode === null ? (
          <SliderRow
            title={tr('增强强度')}
            value={config.enhanceStrength}
            range={[0, 100]}
            format={formatInt}
            onChange={(v) => update((c) => ({ ...c, enhanceStrength: Math.trunc(v) }))}
          />
        ) : null}
      </PanelSectionCard>

      {/* L883–915 滤镜 */}
      <PanelSectionCard title={tr('滤镜')} icon="Tune">
        <FilterPreview page={pageRef} loader={loader} config={config} />
        <SliderRow
          title={tr('亮度')}
          value={config.filterBrightness}
          range={[-100, 100]}
          format={formatInt}
          onChange={(v) => update((c) => ({ ...c, filterBrightness: Math.trunc(v) }))}
        />
        <SliderRow
          title={tr('对比度')}
          value={config.filterContrast}
          range={[-100, 100]}
          format={formatInt}
          onChange={(v) => update((c) => ({ ...c, filterContrast: Math.trunc(v) }))}
        />
        <SliderRow
          title={tr('饱和度')}
          value={config.filterSaturation}
          range={[-100, 100]}
          format={formatInt}
          onChange={(v) => update((c) => ({ ...c, filterSaturation: Math.trunc(v) }))}
        />
        <SliderRow
          title={tr('色调')}
          value={config.filterHue}
          range={[-180, 180]}
          format={formatDegrees}
          onChange={(v) => update((c) => ({ ...c, filterHue: Math.trunc(v) }))}
        />
        <SliderRow
          title="Gamma"
          value={config.filterGamma}
          range={[0.5, 2.2]}
          format={formatGamma}
          onChange={(v) => update((c) => ({ ...c, filterGamma: v }))}
        />
        <SliderRow
          title={tr('锐化')}
          value={config.filterSharpen}
          range={[0, 100]}
          format={formatInt}
          onChange={(v) => update((c) => ({ ...c, filterSharpen: Math.trunc(v) }))}
        />
        <SliderRow
          title={tr('阴影')}
          value={config.filterShadow}
          range={[-100, 100]}
          format={formatInt}
          onChange={(v) => update((c) => ({ ...c, filterShadow: Math.trunc(v) }))}
        />
        <SwitchRow
          title={tr('黑白模式')}
          checked={config.filterBW}
          onChange={(v) => update((c) => ({ ...c, filterBW: v }))}
        />
        <button
          type="button"
          className="cmcs-textbtn"
          onClick={() => update((c) => ({ ...c, ...FILTER_RESET_PATCH }))}
        >
          {tr('重置全部滤镜')}
        </button>
      </PanelSectionCard>
    </>
  );
}

/* ── 「旋转本页 +90°」（Kotlin 845–852，单独成组件避免条件内联） ── */

function RotatePageChip(props: {
  pageId: string | null;
  bookState: ComicSheetsBookState;
  onBookStateChange: (next: ComicSheetsBookState) => void;
}) {
  const current = pageRotationFor(props.bookState.pageRotations, props.pageId);
  return (
    <ActionChip
      text={tr('旋转本页 +90°')}
      onClick={() => {
        // Kotlin 846：`if (pageRef != null)` 才写回
        if (props.pageId === null) return;
        props.onBookStateChange({
          ...props.bookState,
          pageRotations: {
            ...props.bookState.pageRotations,
            [props.pageId]: nextPageRotation(current ?? 0),
          },
        });
      }}
    />
  );
}
