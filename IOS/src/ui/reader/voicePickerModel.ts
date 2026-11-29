/**
 * `ui/reader/VoicePickerDialog.kt`（206 行）的移植 —— 全屏音色选择器。
 *
 * 为什么上游要把它抽成独立全屏窗口（Kotlin L46-52 的原话）：
 * 列表原先内联在听书弹窗里，而那个弹窗本身是定高可滚动容器，列表被压到只剩一行、
 * 末行还常被裁成半截字。改成独立全屏后列表自己滚，每行单行省略，不再出现"像乱码"的裁切。
 *
 * 逐条对应的 Kotlin 行为：
 *   L44        `data class VoiceRow(id, label, detail)`        → `VoiceRow`
 *   L65-71     `filter` + `visible`（三字段不区分大小写的 includes） → `filterVoiceRows`
 *   L94        `tr("共 %s 项")` 换成行数                      → 调用方拼，这里给 `voiceCountLabel`
 *   L110       `tr("搜索语言或音色")`                          → 搜索框 placeholder
 *   L113       `loading` → 顶部 `LinearProgressIndicator`      → 进度条
 *   L125       `tr("重试在线音色")`                            → 重试按钮
 *   L134/L143  `selected` 判定                                → `isSelected`
 *   L148-157   `visible.isEmpty() && !loading` → `tr("没有匹配的音色")` → 空态
 *   L171       `primaryContainer` vs `Transparent`            → 选中行底色
 *   L184/L193  `maxLines = 1` + `Ellipsis`                    → 单行省略
 *   L198-204   选中行尾 `Icons.Filled.Check`                  → 对勾
 *   L130-139   `autoLabel` 作为「自动」项，选中条件是 `selectedId.isEmpty()` → `auto` 行
 *
 * 平台等价偏离（都在这里声明）：
 *   · Compose `Dialog(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)`
 *     → Web 侧是一个占满视口的固定层；`safeDrawing` + `imePadding` → `env(safe-area-inset-*)`
 *     + `padding-bottom: 100dvh 内的可用高度`（用 flex 布局让列表自己收缩，等价于 `imePadding`）。
 *   · `LazyColumn` → 普通可滚 `div`：音色列表是几十项量级，没到需要虚拟化的规模，
 *     引入虚拟列表只会多一个失败面。
 *   · 配色取自 CSS 变量（`--app-primary-container` 等），与主题切换一致。
 */

/** Kotlin L44 `internal data class VoiceRow(id, label, detail)`。 */
export interface VoiceRow {
  readonly id: string;
  readonly label: string;
  readonly detail: string;
}

export interface VoicePickerDialogProps {
  readonly title: string;
  readonly rows: readonly VoiceRow[];
  readonly selectedId: string;
  readonly onPick: (id: string) => void;
  readonly onDismiss: () => void;
  readonly loading?: boolean;
  readonly error?: string | null;
  readonly onRetry?: (() => void) | null;
  /** 「自动」项的文案；为空表示不显示这一项（Kotlin L130 `if (autoLabel != null)`）。 */
  readonly autoLabel?: string | null;
}

/**
 * Kotlin L66-71 `visible`：三个字段**任一**不区分大小写包含即命中。
 *
 * 注意 Kotlin 用的是 `contains(text, ignoreCase = true)`，不是「前缀」也不是
 * 「分词」—— 逐字照搬，避免「搜 ja 搜不到 Japanese」这种回归。
 */
export function filterVoiceRows(rows: readonly VoiceRow[], filter: string): VoiceRow[] {
  const text = filter.trim();
  if (text === '') return [...rows];
  const needle = text.toLowerCase();
  return rows.filter(
    (row) =>
      row.label.toLowerCase().includes(needle) ||
      row.detail.toLowerCase().includes(needle) ||
      row.id.toLowerCase().includes(needle),
  );
}

/**
 * Kotlin L133-135 / L144 `selected` 判定。
 *
 * 「自动」项的选中条件与普通行**相反**：普通行是 `row.id === selectedId`，
 * 自动项是 `selectedId.isEmpty()` —— 因为「自动」代表「不指定音色」。
 */
export function isSelected(rowId: string | null, selectedId: string): boolean {
  if (rowId === null) return selectedId === '';
  return selectedId !== '' && rowId === selectedId;
}

/** Kotlin L94 `tr("共 %s 项").replace("%s", rows.size.toString())` 的计数（不含翻译）。 */
export function voiceCountLabel(count: number): string {
  return String(count);
}

/** Kotlin L148 `visible.isEmpty() && !loading` —— 只有在**非加载中**才显示空态。 */
export function shouldShowVoiceEmpty(visible: readonly VoiceRow[], loading: boolean): boolean {
  return visible.length === 0 && !loading;
}

/** 选中行底色（Kotlin L171）。 */
export const VOICE_ROW_SELECTED_BG = 'var(--app-primary-container)';
export const VOICE_ROW_IDLE_BG = 'transparent';
