/**
 * ComicSourceImportSheet.tsx — 本地 Venera 漫画源 JS 批量导入的**预览面板**。
 *
 * 权威源（Android 1.6.9）：
 *   · `ui/source/ComicSourceImportSheet.kt`（96 行）—— 本文件逐行对应的呈现层；
 *   · `ui/source/SourceManagementScreen.kt` L566-597 —— 导入方式面板里新增的
 *     「导入漫画源 JS 文件」一行 + `comicImport?.let { ComicSourceImportSheet(...) }`
 *     的挂载点（由 `SourceManagementPage.tsx` 负责，本文件不含该挂载逻辑）；
 *   · `source/SourceViewModel.kt` L55-107 —— `ComicImport(candidates, busy, overflow)`
 *     状态机、`previewComicSources` / `dismissComicImport` / `installComicSources`
 *     三次状态迁移与安装结果文案。
 *
 * 与 Kotlin 的结构对应：
 *   Kotlin                                        → 这里
 *   L32-37  `ComicSourceImportSheet(preview, existing, onDismiss, onInstall)`
 *                                                 → `ComicSourceImportSheetProps`
 *   L39-42  `remember(candidates) { … }` 默认勾选  → `useState` + `useEffect`
 *   L43     `WenkuActionSheet(title, dismissEnabled = !busy)`
 *                                                 → `WenkuActionSheet`（同一组件）
 *   L44-49  忙态：`CircularProgressIndicator` + 一句文案
 *                                                 → `AppProgressIndicator` + `comicImportBusyText`
 *   L52-53  `仅安装你信任的 Venera 兼容脚本。`     → `COMIC_IMPORT_TRUST_NOTICE`
 *   L54-80  每个候选：分隔线 / 标题 / 三级详情 / 勾选框
 *                                                 → `.comic-import__row` 系列
 *   L81-84  `if (preview.overflow > 0)` 溢出提示    → `comicImportOverflowText` 的同款格式化
 *   L88-94  `if (!busy) WenkuTextButton(导入所选（n）)`
 *                                                 → `WenkuTextButton`（同一组件）
 *
 * 三条不可省的交互语义（详见 `@core/ui/comicSourceImportSheet` 的注释）：
 *   1. 默认勾选 =「没装过的 ∩ 不在现有源里的 ∩ 能解析出 id 的」；
 *   2. 详情行三级分支（解析失败红字 / 替换现有版本 x → y / key · version）；
 *   3. 忙态只显示进度、底部按钮整个不渲染。
 *
 * ADAPTATION：
 *   - `AnimatedContent(preview.busy)` → 两棵互斥子树（忙态不渲染列表，列表态不渲染进度）。
 *   - `MaterialTheme.colorScheme.*` → 页面既有的 `--wenku-*` / `--color-*` 变量，
 *     暗色覆盖与 `sources.css` 同一套（见 `comicSourceImport.css`）。
 *   - 勾选框用原生 `<input type="checkbox">`：`Checkbox(checked, onCheckedChange)` 的
 *     语义在 Web 上就是原生复选框，键盘与读屏免费。
 */

import { useMemo, useState } from 'react';

import { tr } from '@core/i18n';
import {
  COMIC_IMPORT_TRUST_NOTICE,
  COMIC_SOURCE_IMPORT_SHEET_TITLE,
  comicImportBusyText,
  comicImportButtonEnabled,
  comicImportDismissEnabled,
  comicImportShowDivider,
  defaultImportSelection,
  importCandidateDetail,
} from '@core/ui/comicSourceImportSheet';
import {
  importedSourceId,
  type ImportedSourceCandidate,
} from '@core/source/js/importedComicSources';
import { AppProgressIndicator } from '@ui/components/AppProgressIndicator';
import { WenkuActionSheet } from '@ui/components/wenku/WenkuActionSheet';
import { WenkuTextButton } from '@ui/components/wenku/WenkuGlass';

import '../../../styles/comicSourceImport.css';

/**
 * Kotlin `tr("…%d…").format(n)` 的 Web 写法：模板本身过词表，再按顺序填 `%d`。
 *
 * `@core/ui/comicSourceImportSheet` 的 `comicImportButtonLabel` / `comicImportOverflowText`
 * 返回的是**中文裸字面量**（它们只做拼接，不过 `tr()`），所以英文界面下必须在这里走
 * 一次 `tr()` —— 词表里这两条 key 与 Kotlin 的 `Strings.kt` 完全一致。
 */
function fillCounts(template: string, ...counts: readonly number[]): string {
  let out = template;
  for (const count of counts) out = out.replace('%d', String(count));
  return out;
}

/** `ImportedSourceDefinition` → Kotlin 的 `definition.id`（= `importedSourceId(key)`）。 */
function candidateId(candidate: ImportedSourceCandidate): string | null {
  const definition = candidate.definition;
  if (definition === null) return null;
  try {
    return importedSourceId(definition.key);
  } catch {
    // 预览面板不该因为一条坏候选整片崩掉。
    return null;
  }
}

export interface ComicSourceImportPreview {
  readonly candidates: readonly ImportedSourceCandidate[];
  /** `preview.busy` —— 识别中或安装中；此时只显示进度。 */
  readonly busy: boolean;
  /** `preview.overflow` —— 超出一次 20 个上限、未检查的数量。 */
  readonly overflow: number;
}

export interface ComicSourceImportSheetProps {
  readonly preview: ComicSourceImportPreview;
  readonly availabilityNotice?: string | undefined;
  /**
   * 已安装的全部书源：`id → 版本号`（取不到时为 `null`）。
   *
   * 键集合用于「默认勾选排除已被占用的 id」，值用于详情行的
   * `existing[id] as? JsComicSource` 兜底（Kotlin L61-62）。
   */
  readonly existing: ReadonlyMap<string, string | null>;
  readonly onDismiss: () => void;
  readonly onInstall: (selected: ReadonlySet<string>) => void;
}

interface Row {
  readonly candidate: ImportedSourceCandidate;
  readonly name: string;
  /** 可勾选时非 null（= Kotlin `definition != null` 分支才画 Checkbox）。 */
  readonly id: string | null;
  readonly detail: ReturnType<typeof importCandidateDetail>;
}

export function ComicSourceImportSheet(props: ComicSourceImportSheetProps) {
  const { candidates, busy, overflow } = props.preview;
  const { existing } = props;

  /**
   * `defaultImportSelection` 的第二参是**键集合**（Kotlin `existing::containsKey`），
   * 而 props 为了详情行还带着版本值，所以这里只把键摊出来。`props.existing` 的身份
   * 稳定（页面用 `useMemo` 造），键集合也按同一依赖记忆化。
   */
  const existingIds = useMemo(() => new Set(existing.keys()), [existing]);

  /**
   * Kotlin L39-42 `remember(candidates) { mutableStateOf(…) }` 的 React 写法。
   *
   * `remember(candidates)` 的 key 只有 **candidates**：候选换了一批就重算默认勾选，
   * `existing` 变了不重算（它对默认勾选的影响只在重算那一刻取值，与 Kotlin 一致）。
   *
   * 用「渲染期比对上一批 candidates 再 setState」而不是 `useEffect`：
   *   ① 与 `remember` 同相位 —— 默认勾选在第 1 次绘制前就是对的，不会先闪一帧「全不选」；
   *   ② 避免 effect 里的级联渲染（`react-hooks/set-state-in-effect`）。
   * 这是 React 官方「props 变化时调整 state」的模式。
   */
  const [selectionSource, setSelectionSource] = useState(candidates);
  const [selected, setSelected] = useState<ReadonlySet<string>>(() =>
    defaultImportSelection(candidates, existingIds, candidateId),
  );
  if (selectionSource !== candidates) {
    setSelectionSource(candidates);
    setSelected(defaultImportSelection(candidates, existingIds, candidateId));
  }

  const rows: Row[] = candidates.map((candidate) => {
    const definition = candidate.definition;
    const id = candidateId(candidate);
    const detail = importCandidateDetail(
      candidate,
      definition === null
        ? null
        : { id: id ?? '', key: definition.key, version: definition.version },
      id === null ? null : (existing.get(id) ?? null),
    );
    return { candidate, name: definition?.name ?? candidate.fileName, id, detail };
  });

  const overflowText =
    overflow > 0 ? fillCounts(tr('每次最多导入 20 个，另有 %d 个未检查'), overflow) : null;

  const toggle = (id: string, checked: boolean): void => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  return (
    <WenkuActionSheet
      title={tr(COMIC_SOURCE_IMPORT_SHEET_TITLE)}
      onDismiss={props.onDismiss}
      dismissEnabled={comicImportDismissEnabled(busy)}
      testId="comic-source-import-sheet"
    >
      {busy ? (
        // L44-49：忙态只显示进度 + 一句文案，列表与底部按钮都不渲染。
        <div className="comic-import__busy wenku-sheet__part" role="status" aria-live="polite">
          <AppProgressIndicator size={24} aria-label={comicImportBusyText(candidates.length)} />
          <span className="comic-import__busy-text">{comicImportBusyText(candidates.length)}</span>
        </div>
      ) : (
        <>
          <p className="comic-import__notice wenku-sheet__part">{tr(COMIC_IMPORT_TRUST_NOTICE)}</p>
          {props.availabilityNotice ? (
            <p className="comic-import__notice wenku-sheet__part">{tr(props.availabilityNotice)}</p>
          ) : null}
          <div className="comic-import__list wenku-sheet__part">
            {rows.map((row, index) => {
              const id = row.id;
              return (
                <div
                  className="comic-import__row-wrap"
                  key={`${row.candidate.fileName}-${String(index)}`}
                >
                  {/* L56：第一个候选之前不画分隔线。 */}
                  {comicImportShowDivider(index) ? (
                    <div className="comic-import__divider" role="presentation" />
                  ) : null}
                  <div className="comic-import__row">
                    <div className="comic-import__row-main">
                      <span className="comic-import__name" title={row.name}>
                        {row.name}
                      </span>
                      <span
                        className={
                          row.detail.kind === 'error'
                            ? 'comic-import__detail comic-import__detail--error'
                            : 'comic-import__detail'
                        }
                      >
                        {row.detail.text}
                      </span>
                    </div>
                    {id === null ? null : (
                      <input
                        type="checkbox"
                        className="comic-import__checkbox"
                        checked={selected.has(id)}
                        aria-label={row.name}
                        onChange={(event) => toggle(id, event.target.checked)}
                      />
                    )}
                  </div>
                </div>
              );
            })}
          </div>
          {overflowText === null ? null : (
            <p className="comic-import__overflow wenku-sheet__part">{overflowText}</p>
          )}
          <WenkuTextButton
            className="comic-import__submit wenku-sheet__part"
            text={fillCounts(tr('导入所选（%d）'), selected.size)}
            onClick={() => props.onInstall(selected)}
            selected
            enabled={comicImportButtonEnabled(selected.size)}
            symbol="Check"
            testId="comic-source-import-install"
          />
        </>
      )}
    </WenkuActionSheet>
  );
}
