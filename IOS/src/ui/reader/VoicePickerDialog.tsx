/**
 * `ui/reader/VoicePickerDialog.kt` L54-206 的 React 形态：
 * 组件本体 `VoicePickerDialog` + 行组件 `VoicePickerRow`。
 *
 * 纯逻辑（筛选 / 选中判定 / 空态）在 `voicePickerDialog.ts`，这里只做渲染，
 * 两者分开是为了让「筛选语义」能被单测直接钉住，不必挂载整棵 DOM。
 *
 * 与 Compose 的渲染对应关系见 `voicePickerDialog.ts` 顶部那张表。
 */
import { useMemo, useState } from 'react';
import { tr } from '@core/i18n/locale';
import {
  filterVoiceRows,
  isSelected,
  shouldShowVoiceEmpty,
  VOICE_ROW_IDLE_BG,
  VOICE_ROW_SELECTED_BG,
  type VoiceRow,
} from './voicePickerModel';

/** Kotlin L164-206 `VoicePickerRow`：单行 —— 主标题 + 副标题，选中时右侧对勾。 */
export function VoicePickerRow(props: {
  readonly label: string;
  readonly detail: string;
  readonly selected: boolean;
  readonly onClick: () => void;
}) {
  return (
    <div
      role="button"
      tabIndex={0}
      aria-pressed={props.selected}
      onClick={props.onClick}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        props.onClick();
      }}
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 12,
        width: '100%',
        padding: '12px 18px',
        background: props.selected ? VOICE_ROW_SELECTED_BG : VOICE_ROW_IDLE_BG,
        cursor: 'pointer',
      }}
    >
      <div style={{ flex: 1, minWidth: 0 }}>
        {/* L181-187：单行省略，选中加粗。 */}
        <div
          style={{
            fontWeight: props.selected ? 600 : 400,
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
          }}
        >
          {props.label}
        </div>
        {/* L188-196：副标题只在非空时渲染，同样单行省略。 */}
        {props.detail.trim() !== '' ? (
          <div
            style={{
              fontSize: 12,
              color: 'var(--app-text-secondary)',
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            }}
          >
            {props.detail}
          </div>
        ) : null}
      </div>
      {/* L198-204：选中行尾的对勾。 */}
      {props.selected ? (
        <span aria-hidden style={{ color: 'var(--app-primary)', flex: '0 0 auto' }}>
          ✓
        </span>
      ) : null}
    </div>
  );
}

/**
 * Kotlin L54-162 `VoicePickerDialog`：全屏音色选择器。
 *
 * `onPick('')` 表示「自动」（不指定音色），与 Kotlin L136 的 `onPick("")` 一致。
 */
export function VoicePickerDialog(props: {
  readonly title: string;
  readonly rows: readonly VoiceRow[];
  readonly selectedId: string;
  readonly onPick: (id: string) => void;
  readonly onDismiss: () => void;
  readonly loading?: boolean;
  readonly error?: string | null;
  readonly onRetry?: (() => void) | null;
  readonly autoLabel?: string | null;
}) {
  const [filter, setFilter] = useState('');
  const loading = props.loading ?? false;
  const error = props.error ?? null;
  const autoLabel = props.autoLabel ?? null;

  // L66-71：rows 或 filter 变才重算（对应 Kotlin 的 `remember(rows, filter)`）。
  const visible = useMemo(() => filterVoiceRows(props.rows, filter), [props.rows, filter]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={props.title}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 60,
        display: 'flex',
        flexDirection: 'column',
        background: 'var(--app-bg)',
        // 对应 `windowInsetsPadding(WindowInsets.safeDrawing)`
        paddingTop: 'env(safe-area-inset-top, 0px)',
        paddingBottom: 'env(safe-area-inset-bottom, 0px)',
        paddingLeft: 'env(safe-area-inset-left, 0px)',
        paddingRight: 'env(safe-area-inset-right, 0px)',
      }}
    >
      {/* L87-105：标题 + 计数 + 关闭。 */}
      <div style={{ display: 'flex', alignItems: 'center', padding: '12px 18px', gap: 12 }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 18, fontWeight: 600 }}>{props.title}</div>
          {/* L93-97：`tr("共 %s 项")` 的行数。 */}
          <div style={{ fontSize: 12, color: 'var(--app-text-secondary)' }}>
            {tr('共 %s 项').replace('%s', String(props.rows.length))}
          </div>
        </div>
        <button type="button" aria-label={tr('关闭')} onClick={props.onDismiss}>
          ✕
        </button>
      </div>

      {/* L106-112：搜索框。 */}
      <div style={{ padding: '0 18px' }}>
        <input
          type="search"
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
          placeholder={tr('搜索语言或音色')}
          style={{ width: '100%' }}
        />
      </div>

      {/* L113：加载中进度条（不占交互）。 */}
      {loading ? (
        <div role="progressbar" aria-label={tr('加载中')} style={{ height: 3, marginTop: 8, background: 'var(--app-primary)' }} />
      ) : null}

      {/* L114-127：错误 + 重试。 */}
      {error !== null ? (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '4px 18px' }}>
          <div style={{ flex: 1, fontSize: 12, color: 'var(--app-error)' }}>{error}</div>
          {props.onRetry != null ? (
            <button type="button" onClick={props.onRetry}>{tr('重试在线音色')}</button>
          ) : null}
        </div>
      ) : null}

      <hr style={{ border: 0, borderTop: '1px solid var(--app-divider)', margin: '8px 0 0' }} />

      {/* L129-158：列表。`flex: 1` + `overflowY: auto` 等价于 LazyColumn 的 `weight(1f)`。 */}
      <div style={{ flex: 1, overflowY: 'auto' }}>
        {/* L130-139：「自动」项 —— 选中条件是 selectedId 为空。 */}
        {autoLabel !== null ? (
          <VoicePickerRow
            label={autoLabel}
            detail=""
            selected={isSelected(null, props.selectedId)}
            onClick={() => props.onPick('')}
          />
        ) : null}
        {/* L140-147：普通行，key 是 row.id。 */}
        {visible.map((row) => (
          <VoicePickerRow
            key={row.id}
            label={row.label}
            detail={row.detail}
            selected={isSelected(row.id, props.selectedId)}
            onClick={() => props.onPick(row.id)}
          />
        ))}
        {/* L148-157：空态 —— 只在非加载中显示（否则加载时会闪一下"没有匹配"）。 */}
        {shouldShowVoiceEmpty(visible, loading) ? (
          <div style={{ padding: 24, color: 'var(--app-text-secondary)' }}>{tr('没有匹配的音色')}</div>
        ) : null}
      </div>
    </div>
  );
}
