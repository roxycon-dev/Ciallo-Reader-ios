import { useEffect, useRef, type CSSProperties } from 'react';
import { AdaptiveSpec } from '../../../core/glass/adaptiveSpec';
import { showToast } from '../Toast';
import { AppIconButton } from '../CustomButtons';
import { FaqExpandableItem } from './FaqExpandableItem';
import { FlowStepItem, HelpSectionHeader, TextDetailCard } from './HelpSection';
import { JSON_TEMPLATE } from './JsonSourceGuideCard';
import { tr } from '@core/i18n';
import {
  clearStaleDownloadTemps,
  noStaleTempsMessage,
  staleTempsClearedMessage,
} from '@core/help/staleDownloadTemps';
import { getPlatform } from '@platform/index';

/**
 * Kotlin → TS map
 * ──────────────
 * - `ui/help/LibraryHelpBottomSheet.kt` (327 non-blank lines) — FULL PORT
 *   lines 37-354 `@Composable LibraryHelpBottomSheet(onDismissRequest, onOpenSourceManager, modifier)`
 *   lines 45-57  `ModalBottomSheet(fillMaxHeight(0.9f), padding(h12 v8), 24.dp shape)`
 *                → a fixed overlay sheet with the same metrics
 *   lines 59-101 the 64dp title bar (HelpCenter icon + 「书库使用手册」 + close)
 *   lines 115-127 the welcome card
 *   lines 130-152 「1. 快速上手」 four FlowStepItems (strings verbatim)
 *   lines 155-184 「2…5」 TextDetailCards (strings verbatim)
 *   lines 187-209 「6. 常见问题」 four FaqExpandableItems (strings verbatim)
 *   lines 213-295 「快捷操作」 打开书源管理 / 查看JSON模板 (clipboard)
 *   lines 297-328 清除下载临时文件 (30-minute .tmp sweep)
 *   lines 332-349 the version footer (strings verbatim)
 *
 * ADAPTATION — `ModalBottomSheet` → a fixed-position bottom sheet.
 * `onDismissRequest` + the Android back gesture map to (a) the close button,
 * (b) `Escape`, (c) an explicit `onDismissRequest` call from the host.
 *
 * `AppToast.makeText(context, msg, Toast.LENGTH_SHORT).show()` → `showToast(msg)`.
 *
 * 已修正的偏差（对照 Kotlin 原文）
 * ──────────────────────────────
 *  F1 `shortcut_clear_cache` 只在宿主传了 `deleteStaleDownloadTemps` 时才渲染，
 *     而唯一的宿主 `SettingsPage.tsx` **从来没有传**，于是「清除下载临时文件」这张卡
 *     在真机上永远不出现。Kotlin L300-331 是**无条件**渲染的。现在默认实现走平台
 *     `FileSystemApi`（`@core/help/staleDownloadTemps`，30 分钟 / `*.tmp` 逐字照抄），
 *     卡片因此总是可见，同时保留注入点供测试替换。
 *  F2 「打开书源管理」此前先调 `props.onDismissRequest()` 再调 `onOpenSourceManager()`；
 *     Kotlin L234 只调 `openSourceManager()`（关不关面板由宿主决定）。多余的 dismiss 已删。
 *  F3 版式：Kotlin 的滚动列 `spacedBy(16.dp)`，每个小节自己是一层 `spacedBy(8.dp)` 的
 *     `Column`。端口此前把所有节点平铺成一层 8px，导致小节之间缺 16dp 的层级间隔。
 *     现在按 Kotlin 的分组还原（用 inline style，样式表不在本次可改范围）。
 */
export const COPY_TEMPLATE_MESSAGE = '已复制 JSON 示例模板到剪贴板';

/** Kotlin L110-117 的滚动列 `Arrangement.spacedBy(16.dp)`。 */
const SCROLL_COLUMN_STYLE: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 16 };
/** Kotlin L134 / L159 / L167 / L175 / L183 / L191 每个小节的 `spacedBy(8.dp)`。 */
const SECTION_GROUP_STYLE: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 8 };

/**
 * 平台文件系统根：`Context.filesDir` 的 Web/iOS 等价物。
 *
 * 平台 `FileSystemApi` 的路径是**相对 `Directory.Data`** 的，`filesDir` 因此是空串
 * （`bookRepositoryDisk.ts` L195 `filesDir: () => Promise.resolve('')`、
 * `platform/web/platformAdapters.ts` L149 的 `root` 默认也是 `''`）。
 * 于是 `File(context.filesDir, "downloads")` 在这套端口上就是 `downloads`
 * —— 与真正落盘的 `appStore.ts` L1022 `downloadsDir: 'downloads'` 一致。
 * 若这里写 `'files'`，清扫会永远看向一个不存在的 `files/downloads`。
 */
const PLATFORM_FILES_DIR = '';

/** Kotlin L306-315 的默认接线：平台 FS 上跑同一套 30 分钟 / `.tmp` 清扫。 */
function defaultDeleteStaleDownloadTemps(): Promise<number> {
  return clearStaleDownloadTemps(getPlatform().fs, PLATFORM_FILES_DIR, Date.now());
}

export interface LibraryHelpBottomSheetProps {
  onDismissRequest: () => void;
  onOpenSourceManager: () => void;
  className?: string;
  /**
   * 覆盖「清除下载临时文件」的清扫实现（测试注入点）。省略时走平台
   * `FileSystemApi`：`filesDir/downloads/*.tmp` 里 30 分钟前的旧文件，
   * 返回**列出的**条数（= Kotlin `stale.size`，不是删除成功数）。
   */
  deleteStaleDownloadTemps?: () => Promise<number>;
  /** Brand mint + secondary, used by the shortcut cards. */
  primary?: string;
  secondary?: string;
}

export function LibraryHelpBottomSheet(props: LibraryHelpBottomSheetProps) {
  const primary = props.primary ?? '#059669';
  const secondary = props.secondary ?? '#10B981';
  const sheetRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') props.onDismissRequest();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [props]);

  const copyTemplate = (): void => {
    const write = (): void => {
      if (typeof navigator !== 'undefined' && navigator.clipboard !== undefined) {
        void navigator.clipboard.writeText(JSON_TEMPLATE);
      }
    };
    write();
    showToast(tr(COPY_TEMPLATE_MESSAGE));
  };

  /**
   * Kotlin L306-315：清扫跑在 IO 线程，完成后弹一条 toast。
   * 计数 > 0 → L312 的裸字符串；否则 L311 的 `tr("没有可清理的下载临时文件")`。
   */
  const clearTemps = (): void => {
    const sweep = props.deleteStaleDownloadTemps ?? defaultDeleteStaleDownloadTemps;
    void sweep()
      .then((count) => {
        showToast(count > 0 ? staleTempsClearedMessage(count) : tr(noStaleTempsMessage()));
      })
      .catch(() => {
        // 平台 FS 不可用时仍要给出结论，不能让按钮看起来毫无反应。
        showToast(tr(noStaleTempsMessage()));
      });
  };

  return (
    <div className="library-help-sheet" role="dialog" aria-modal="true" aria-label={tr('书库使用手册')}>
      <div
        className="library-help-sheet__scrim"
        onClick={props.onDismissRequest}
        aria-hidden="true"
      />
      <div
        ref={sheetRef}
        className={['library-help-sheet__panel', props.className ?? ''].filter(Boolean).join(' ')}
        data-testid="library_help_bottom_sheet"
      >
        <div className="library-help-sheet__inner" style={{ maxWidth: AdaptiveSpec.sheetMaxWidth }}>
          {/* 顶部标题栏 */}
          <div className="library-help-sheet__titlebar">
            <div className="library-help-sheet__titlebar-row">
              <div className="library-help-sheet__titlebar-left">
                <span style={{ color: primary }} aria-label={tr('帮助中心')}>
                  <HelpCenterIcon />
                </span>
                <span style={{ width: 8 }} />
                <h1 className="library-help-sheet__title">{tr('书库使用手册')}</h1>
              </div>
              <AppIconButton
                onClick={props.onDismissRequest}
                data-testid="close_help_bottom_sheet_button"
              >
                <span aria-label={tr('关闭帮助')} style={{ color: '#61666D' }}>
                  <CloseIcon />
                </span>
              </AppIconButton>
            </div>
          </div>

          <hr className="library-help-sheet__divider" />

          <div className="library-help-sheet__scroll" style={SCROLL_COLUMN_STYLE}>
            {/* 欢迎提示 */}
            <div
              className="library-help-welcome"
              style={{ background: rgba(primary, 0.1), color: primary, marginBottom: 0 }}
            >
              {tr('书库使用手册已更新：快速掌握搜索、下载与书源管理。')}
            </div>

            {/* 1. 快速上手 —— Kotlin L134-156 的 spacedBy(8.dp) 小节 */}
            <div className="help-section-group" style={SECTION_GROUP_STYLE}>
              <HelpSectionHeader title={tr('1. 快速上手')} />
              <FlowStepItem
                stepNumber="1"
                title={tr('选择书源')}
                desc={tr('顶部书源选择器可切换小说源或漫画源；选择“聚合漫画（全部）”可并行搜索已启用的漫画源。Venera 源可在书源管理中更新。')}
              />
              <FlowStepItem
                stepNumber="2"
                title={tr('搜索图书')}
                desc={tr('输入书名或作者后点击搜索 / 回车；可按小说或漫画查看分类结果。点击搜索框会显示搜索历史，点历史词可直接再次搜索，也可一键清空。')}
              />
              <FlowStepItem
                stepNumber="3"
                title={tr('下载与阅读')}
                desc={tr('结果卡片点击“下载/阅读”：小说自动后台下载到书架，漫画先进章节页，选择章节在线阅读或下载。')}
              />
              <FlowStepItem
                stepNumber="4"
                title={tr('打开书架')}
                desc={tr('下载完成的书籍会出现在书架，点击即可打开阅读器，支持离线阅读。')}
              />
            </div>

            {/* 2. 搜索与搜索历史 */}
            <div className="help-section-group" style={SECTION_GROUP_STYLE}>
              <HelpSectionHeader title={tr('2. 搜索与搜索历史')} />
              <TextDetailCard text={tr('点击搜索框且输入为空时，会显示最近 10 条搜索历史；点历史词直接搜索，点“清空”删除全部历史。漫画聚合搜索会优先显示先返回的结果，再补齐其他源和标题变体；个别源失败不会阻塞其他源。')} />
            </div>

            {/* 3. 下载与进度 */}
            <div className="help-section-group" style={SECTION_GROUP_STYLE}>
              <HelpSectionHeader title={tr('3. 下载与进度')} />
              <TextDetailCard text={tr('书库右上角下载按钮可打开下载面板查看任务进度、速度与剩余大小；支持小说整本下载和漫画章节下载，完成后可离线阅读。漫画下载支持暂停后续传；Z-Library 下载前可能需要登录，按提示进入登录窗口即可。')} />
            </div>

            {/* 4. 书源管理 */}
            <div className="help-section-group" style={SECTION_GROUP_STYLE}>
              <HelpSectionHeader title={tr('4. 书源管理')} />
              <TextDetailCard text={tr('管理书源：可启用或停用来源、导入自定义 JSON 书源、更新 Venera 漫画源，也可删除失效源。成人漫画源已固定开启，无需连续点击解锁或打开专用开关；等待 Venera 源列表更新后，返回书库并在漫画书源选择器中选择对应来源。自定义源兼容 Legado 规则与 JSON API。')} />
            </div>

            {/* 5. 漫画阅读 */}
            <div className="help-section-group" style={SECTION_GROUP_STYLE}>
              <HelpSectionHeader title={tr('5. 漫画阅读')} />
              <TextDetailCard text={tr('在线阅读优先加载当前页并渐进显示后续图片，支持单页、滚动和仿真翻页等模式。章节可添加书签；作品详情可查看标签、神回入口及神回排行榜。站外链接章节一般只能在线阅读，推荐优先选择站内章节下载。')} />
            </div>

            {/* 6. 常见问题 */}
            <div className="help-section-group" style={SECTION_GROUP_STYLE}>
              <HelpSectionHeader title={tr('6. 常见问题')} />
              <FaqExpandableItem
                question={tr('为什么搜索没有结果？')}
                answer={tr('确认当前书源已启用且网络正常；可尝试切换“聚合漫画（全部）”或更换关键词。个别源因站点维护 / 网络波动失败时，不影响其他源继续搜索。')}
              />
              <FaqExpandableItem
                question={tr('下载后书架没有书？')}
                answer={tr('下载完成后系统需要解析 / 打包，稍等片刻再进入书架刷新。漫画需要先在章节页下载章节，才会出现在书架。')}
              />
              <FaqExpandableItem
                question={tr('成人漫画源不显示？')}
                answer={tr('成人漫画源已固定开启，无需点击解锁或使用开关。请在书源管理中更新 Venera 源列表，更新完成后回到书库，在漫画书源选择器中选择需要的来源。')}
              />
              <FaqExpandableItem
                question={tr('自定义 JSON 源搜不到？')}
                answer={tr('先确认 listSelector / detailUrl 与站点当前 HTML 匹配，推荐先用 @css: 规则，并用浏览器开发者工具核对元素类名；需要登录或 JS 渲染的站点暂不支持。')}
              />
            </div>

            <div style={{ height: 8 }} />

            {/* 快捷操作 */}
            <p className="library-help-sheet__quick-title">{tr('快捷操作')}</p>

            <div className="library-help-sheet__quick-row">
              <button
                type="button"
                className="library-help-shortcut"
                data-testid="shortcut_open_source_manager"
                style={{ background: rgba(primary, 0.08), color: primary }}
                onClick={() => {
                  // Kotlin L234 `openSourceManager()` —— 只有这一个动作，关不关面板由宿主决定。
                  props.onOpenSourceManager();
                }}
              >
                {tr('打开书源管理')}
              </button>
              <button
                type="button"
                className="library-help-shortcut"
                data-testid="shortcut_copy_template"
                style={{ background: rgba(secondary, 0.08), color: secondary }}
                onClick={copyTemplate}
              >
                {tr('查看JSON模板')}
              </button>
            </div>

            {/* Kotlin L300-331 —— 无条件渲染（此前只在宿主注入回调时才出现，真机上永远缺失） */}
            <button
              type="button"
              className="library-help-shortcut library-help-shortcut--full"
              data-testid="shortcut_clear_cache"
              style={{ background: 'rgba(220, 38, 38, 0.15)', color: '#DC2626' }}
              onClick={clearTemps}
            >
              {tr('清除下载临时文件')}
            </button>

            <div style={{ height: 16 }} />

            {/* 版本信息 */}
            <div className="library-help-sheet__footer">
              <p className="library-help-sheet__footer-title">{tr('Ciallo Reader · 书库引擎')}</p>
              <p className="library-help-sheet__footer-sub">{tr('Legado Rule Compatible · Venera JS 兼容')}</p>
              <div style={{ height: 24 }} />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function rgba(hex: string, alpha: number): string {
  const raw = hex.trim().replace(/^#/, '');
  const full =
    raw.length === 3
      ? raw
          .split('')
          .map((c) => c + c)
          .join('')
      : raw;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return hex;
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function HelpCenterIcon() {
  return (
    <svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor" aria-hidden="true">
      <path d="M11 18h2v-2h-2v2zm1-16C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm0 18c-4.41 0-8-3.59-8-8s3.59-8 8-8 8 3.59 8 8-3.59 8-8 8zm0-14c-2.21 0-4 1.79-4 4h2c0-1.1.9-2 2-2s2 .9 2 2c0 2-3 1.75-3 5h2c0-2.25 3-2.5 3-5 0-2.21-1.79-4-4-4z" />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor" aria-hidden="true">
      <path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z" />
    </svg>
  );
}
