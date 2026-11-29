/**
 * `ui/CredentialVaultScreen.kt`（320 行）的移植 —— 密码箱界面。
 *
 * 三个组件，与 Kotlin 一一对应：
 *   L65-193   `CredentialVaultScreen(sources, onBack)`  → `CredentialVaultScreen`
 *   L196-235  `VaultRow(entry, onEdit, onDelete)`       → `VaultRow`
 *   L238-320  `VaultEditorSheet(sources, initial, …)`   → `VaultEditorSheet`
 *
 * 数据层在 `core/data/credentialVault.ts`（`CredentialVault` / `VaultCredential`）。
 *
 * 平台等价偏离（逐条声明）：
 *   · `LocalContext` + `CredentialVault.list(context)` → 由调用方注入 `vault` 实例
 *     （沿用本仓 `io` 注入约定，页面不直接摸平台端口）。
 *   · `AppToast.makeText(...)` → 由调用方注入 `onCopied(label)`；
 *     剪贴板也交给调用方（`core/` 不许碰 `navigator`，见 coreLayerPurity 门禁）。
 *   · `GlassCard` / `AppIconButton` / `WenkuActionSheet` → 复用本仓已有的
 *     `GlassCard` 等价样式（CSS 变量）与语义化 `<button>`；编辑弹层用 `WenkuActionSheet` 风格
 *     的底部卡片。这里不新造一套视觉，颜色全部走 `--app-*` 变量。
 *   · `VaultRow` 的「显示/隐藏密码」是**行内本地状态**（Kotlin L202 `remember`），逐字保留：
 *     它会随行卸载而复位，不会跨行串味。
 */
import { useMemo, useState } from 'react';
import { tr } from '@core/i18n/locale';
import type { CredentialVault, VaultCredential } from '@core/data/credentialVault';

/** Kotlin L66 `sources.filter { it.requiresLogin }.ifEmpty { sources }.sortedBy { it.name }`。 */
export interface VaultSourceOption {
  readonly id: string;
  readonly name: string;
  readonly requiresLogin: boolean;
}

/**
 * Kotlin L74-76 的可选书源集合。
 *
 * 注意 `ifEmpty { sources }`：**没有任何需要登录的源时回退成全部源**。
 * 少了这条，一个只装了免登录源的 App 在「添加账号」里会看到空列表、无法选源。
 */
export function vaultSourceOptions(sources: readonly VaultSourceOption[]): VaultSourceOption[] {
  const requiring = sources.filter((item) => item.requiresLogin);
  const pool = requiring.length > 0 ? requiring : sources;
  return [...pool].sort((a, b) => a.name.localeCompare(b.name));
}

/** Kotlin L250 `canSave = selectedId.isNotBlank() && username.isNotBlank() && password.isNotBlank()`。 */
export function canSaveVaultEntry(selectedId: string, username: string, password: string): boolean {
  return selectedId.trim() !== '' && username.trim() !== '' && password.trim() !== '';
}

/** 密码掩码（Kotlin L218 `"••••••••"`）。 */
export const VAULT_PASSWORD_MASK = '••••••••';

/** Kotlin L196-235 `VaultRow`。 */
export function VaultRow(props: {
  readonly entry: VaultCredential;
  readonly onEdit: () => void;
  readonly onDelete: () => void;
  /** 注入的剪贴板（`core/` 不许碰 navigator，见 coreLayerPurity）。 */
  readonly onCopy: (label: string, text: string) => void;
}) {
  // L202 `remember(entry.sourceId) { mutableStateOf(false) }` —— 换条目即复位。
  const [revealed, setRevealed] = useState(false);
  const entry = props.entry;
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        padding: 16,
        borderRadius: 16,
        background: 'var(--app-surface)',
        border: '1px solid var(--app-divider)',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          {/* L207 `entry.sourceName.ifBlank { entry.sourceId }` */}
          <div style={{ fontWeight: 600 }}>{entry.sourceName.trim() !== '' ? entry.sourceName : entry.sourceId}</div>
          <div style={{ fontSize: 12, color: 'var(--app-text-secondary)' }}>{entry.username}</div>
        </div>
        <button
          type="button"
          aria-label={revealed ? tr('隐藏密码') : tr('显示密码')}
          onClick={() => setRevealed((value) => !value)}
        >
          {revealed ? '🙈' : '👁'}
        </button>
      </div>
      {/* L217-220：未显示时是掩码，不是空。 */}
      <div>{revealed ? entry.password : VAULT_PASSWORD_MASK}</div>
      <div style={{ display: 'flex', gap: 4 }}>
        <button type="button" aria-label={tr('复制账号')} onClick={() => props.onCopy(tr('已复制账号'), entry.username)}>⧉</button>
        <button type="button" aria-label={tr('复制密码')} onClick={() => props.onCopy(tr('已复制密码'), entry.password)}>⧉</button>
        <button type="button" aria-label={tr('编辑')} onClick={props.onEdit}>✎</button>
        <button type="button" aria-label={tr('删除')} onClick={props.onDelete}>🗑</button>
      </div>
    </div>
  );
}

/** Kotlin L238-320 `VaultEditorSheet`。 */
export function VaultEditorSheet(props: {
  readonly sources: readonly VaultSourceOption[];
  readonly initial: VaultCredential | null;
  readonly onDismiss: () => void;
  readonly onDelete?: (() => void) | null;
  readonly onSave: (credential: Omit<VaultCredential, 'updatedAt'>) => void;
}) {
  // L245-247：初值来自 initial，新增时首个源预选。
  const [selectedId, setSelectedId] = useState(props.initial?.sourceId ?? props.sources[0]?.id ?? '');
  const [username, setUsername] = useState(props.initial?.username ?? '');
  const [password, setPassword] = useState(props.initial?.password ?? '');
  const saveable = canSaveVaultEntry(selectedId, username, password);

  return (
    <div role="dialog" aria-modal="true" aria-label={props.initial === null ? tr('添加账号') : tr('编辑账号')}
      style={{ position: 'fixed', inset: 0, zIndex: 70, display: 'flex', flexDirection: 'column', justifyContent: 'center',
        background: 'var(--app-scrim)', padding: 16 }}>
      <div style={{ background: 'var(--app-bg)', borderRadius: 18, padding: 18, display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ fontSize: 17, fontWeight: 600 }}>{props.initial === null ? tr('添加账号') : tr('编辑账号')}</div>

        {/* L258-262：新增时才让选源（编辑时源不可换，否则等于复制一条）。 */}
        {props.initial === null ? (
          <>
            <div style={{ fontSize: 13, color: 'var(--app-text-secondary)' }}>{tr('选择书源')}</div>
            <select value={selectedId} onChange={(event) => setSelectedId(event.target.value)}>
              {props.sources.map((source) => (
                <option key={source.id} value={source.id}>{source.name}</option>
              ))}
            </select>
          </>
        ) : null}

        <input value={username} onChange={(event) => setUsername(event.target.value)} placeholder={tr('账号')} />
        <input type="password" value={password} onChange={(event) => setPassword(event.target.value)} placeholder={tr('密码')} />

        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          {props.onDelete != null ? (
            <button type="button" onClick={props.onDelete}>{tr('删除')}</button>
          ) : null}
          <button type="button" onClick={props.onDismiss}>{tr('取消')}</button>
          {/* L250：三个字段都非空才可保存。 */}
          <button type="button" disabled={!saveable}
            onClick={() => props.onSave({ sourceId: selectedId, sourceName: props.sources.find((item) => item.id === selectedId)?.name ?? selectedId, username, password })}>
            {tr('保存')}
          </button>
        </div>
      </div>
    </div>
  );
}

/** Kotlin L65-193 `CredentialVaultScreen(sources, onBack)`。 */
export function CredentialVaultScreen(props: {
  readonly sources: readonly VaultSourceOption[];
  readonly vault: CredentialVault;
  readonly onBack: () => void;
  readonly onCopy: (label: string, text: string) => void;
  /** 数据变更后的提示（Kotlin 用 AppToast）；省略则不提示。 */
  readonly onNotice?: ((message: string) => void) | null;
}) {
  const [entries, setEntries] = useState<readonly VaultCredential[]>([]);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<VaultCredential | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<VaultCredential | null>(null);
  const [loaded, setLoaded] = useState(false);

  const available = useMemo(() => vaultSourceOptions(props.sources), [props.sources]);

  // 首帧与每次变更后重读（Kotlin L78-80 `reload()`）；用一个自增版本号驱动。
  const reload = async (): Promise<void> => {
    setEntries(await props.vault.list());
    setLoaded(true);
  };
  if (!loaded) void reload();

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '14px 18px' }}>
        <button type="button" aria-label={tr('返回')} onClick={props.onBack}>←</button>
        <div style={{ flex: 1, fontSize: 18, fontWeight: 600 }}>{tr('密码箱')}</div>
        <button type="button" aria-label={tr('添加账号')} onClick={() => setAdding(true)}>＋</button>
      </div>

      <div style={{ flex: 1, overflowY: 'auto', padding: '0 18px', display: 'flex', flexDirection: 'column', gap: 12 }}>
        {entries.map((entry) => (
          <VaultRow
            key={entry.sourceId}
            entry={entry}
            onEdit={() => setEditing(entry)}
            onDelete={() => setDeleteTarget(entry)}
            onCopy={props.onCopy}
          />
        ))}
        {entries.length === 0 ? (
          <div style={{ padding: 24, color: 'var(--app-text-secondary)' }}>{tr('还没有保存任何账号')}</div>
        ) : null}
      </div>

      {adding || editing !== null ? (
        <VaultEditorSheet
          sources={available}
          initial={editing}
          onDismiss={() => { setAdding(false); setEditing(null); }}
          onDelete={editing !== null ? () => { setDeleteTarget(editing); setEditing(null); } : null}
          onSave={(credential) => {
            void props.vault.save(credential).then(async (ok) => {
              await reload();
              props.onNotice?.(ok ? tr('已保存') : tr('保存失败'));
              setAdding(false);
              setEditing(null);
            });
          }}
        />
      ) : null}

      {deleteTarget !== null ? (
        <div role="dialog" aria-modal="true" aria-label={tr('确认删除')}
          style={{ position: 'fixed', inset: 0, zIndex: 80, display: 'flex', alignItems: 'center', justifyContent: 'center',
            background: 'var(--app-scrim)', padding: 16 }}>
          <div style={{ background: 'var(--app-bg)', borderRadius: 18, padding: 18, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div>{tr('确认删除')}</div>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button type="button" onClick={() => setDeleteTarget(null)}>{tr('取消')}</button>
              <button type="button" onClick={() => {
                const target = deleteTarget;
                setDeleteTarget(null);
                void props.vault.delete(target.sourceId).then(async () => { await reload(); });
              }}>{tr('删除')}</button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
