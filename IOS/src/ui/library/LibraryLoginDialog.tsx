/**
 * `library/LibraryLoginDialog.kt`（1.6.11，218 行）的 React 形态 —— 书库页与书源管理共用的
 * 「登录 Z-Library」窗口。
 *
 * 1.6.11 把登录逻辑从两个页面收进弹窗本身，并新增三件事：
 *   ① 打开时从密码箱自动填入账号，成功后按需写回（`saveToVault` 复选框）；
 *   ② 内置接口失败时按失败类别自动切到「内置网页登录」（站点把人机验证挡在 rpc.php 前面）；
 *   ③ 窗口垂直居中、键盘弹出时随 IME 上移（`centerVertically = true`）。
 *
 * 本组件是**唯一实现**：`LibraryPage`（书库页 L1039-1050）与
 * `SourceManagementPage`（书源管理 L654-665）都挂它，不再各写一份弹窗。
 *
 * 与 Kotlin 的平台等价物：
 *   · `LocalContext` / `CredentialVault.get(context, …)` → 构造函数注入的 `vault`
 *     （默认 `new CredentialVault(getPlatform().secure)`，iOS = Keychain）；
 *   · `ZLibraryNodeConfig.domain` → `domain` 形参（页面各自注入当前节点）；
 *   · `Intent(ACTION_VIEW, …)` → `openExternalUrl` 端口（失败 toast「无法打开注册页面」）；
 *   · `ZLibraryWebLoginDialog` → `@ui/library/ZLibraryWebLoginDialog`（同一 WebView 语义）。
 */
import { useEffect, useMemo, useState } from 'react';

import { CredentialVault, type VaultCredential } from '@core/data/credentialVault';
import { tr } from '@core/i18n';
import { DEFAULT_NODE } from '@core/library/zLibraryNodeManager';
import { createLoginCredential } from '@core/source/loginCredential';
import type { LoginCredential } from '@core/source/loginCredential';
import { LoginError, type LoginFailureKind } from '@core/source/sourceException';
import { getPlatform } from '@platform/index';
import { SourceCredentialFields } from '@ui/components/source/SourceCredentialFields';
import type { SourceResultLike } from '@ui/components/source/sourceCapabilities';
import { WenkuTextButton } from '@ui/components/wenku/WenkuGlass';
import { WenkuActionSheet } from '@ui/components/wenku/WenkuActionSheet';
import { openExternalUrl } from '@ui/lib/openExternalUrl';
import { showToast } from '@ui/toast';

import { ZLibraryWebLoginDialog } from './ZLibraryWebLoginDialog';

/** 弹窗只用到书源的三个成员（与 `BookSource` / `LoginCapableSource` 结构兼容）。 */
export interface LibraryLoginSource {
  readonly id: string;
  readonly name: string;
  login(credential: LoginCredential): Promise<SourceResultLike<unknown>>;
}

/** Kotlin L101-106：这几类失败会回落到内置网页登录。 */
const WEB_FALLBACK_KINDS: ReadonlyArray<LoginFailureKind> = [
  'CREDENTIALS',
  'NEEDS_VERIFICATION',
  'UNRECOGNIZED_RESPONSE',
  'RATE_LIMITED',
];

export interface LibraryLoginDialogProps {
  /** Kotlin `initialMessage`：页面在探测到未登录时塞进来的提示。 */
  readonly initialMessage: string;
  /** Kotlin `source: BookSource?`；null 时提交只显示「当前书源不可用」。 */
  readonly source: LibraryLoginSource | null;
  /** Kotlin `ZLibraryNodeConfig.domain`（当前节点，注册页与网页登录都用它）。 */
  readonly domain: string;
  /** Kotlin `onAuthenticated`：成功后才回调（页面负责关窗 + 重查登录态）。 */
  readonly onAuthenticated: () => void;
  readonly onDismiss: () => void;
  /** 测试 / 原生侧可注入密码箱；缺省走平台安全存储（iOS = Keychain）。 */
  readonly vault?: CredentialVault;
}

export function LibraryLoginDialog(props: LibraryLoginDialogProps) {
  const { domain, source, onAuthenticated, onDismiss } = props;
  const fallbackVault = useMemo(
    () => props.vault ?? new CredentialVault(getPlatform().secure),
    [props.vault],
  );
  const vault = fallbackVault;

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [saveToVault, setSaveToVault] = useState(true);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState(props.initialMessage);
  const [webLogin, setWebLogin] = useState(false);
  const [saved, setSaved] = useState<VaultCredential | null>(null);

  /**
   * Kotlin L60-63 `remember(source?.id) { CredentialVault.get(context, it) }` ——
   * Web 侧 `get` 是异步的，因此只在字段仍为空时回填，避免覆盖用户已经输入的内容。
   */
  useEffect(() => {
    const sourceId = source?.id;
    if (sourceId === undefined) return undefined;
    let cancelled = false;
    void vault.get(sourceId).then((credential) => {
      if (cancelled || credential === null) return;
      setSaved(credential);
      setEmail((current) => (current === '' ? credential.username : current));
      setPassword((current) => (current === '' ? credential.password : current));
    });
    return () => {
      cancelled = true;
    };
  }, [source?.id, vault]);

  /** Kotlin L68-84 `finishSuccess()`。 */
  const finishSuccess = (): void => {
    if (saveToVault && email.trim() !== '' && password.trim() !== '') {
      void vault.save({
        sourceId: source?.id ?? 'zlibrary',
        sourceName: source?.name ?? 'Z-Library',
        username: email.trim(),
        password,
      });
    }
    setLoading(false);
    setMessage(tr('登录成功'));
    onAuthenticated();
  };

  /** Kotlin L86-113 `submit()`。 */
  const submit = (): void => {
    if (source === null) {
      setMessage(tr('当前书源不可用'));
      return;
    }
    setLoading(true);
    setMessage(tr('正在用内置接口登录…'));
    void source.login(createLoginCredential({ username: email.trim(), password })).then(
      (result) => {
        if (result.kind === 'success') {
          finishSuccess();
          return;
        }
        setLoading(false);
        setMessage(result.exception.message !== '' ? result.exception.message : tr('登录失败'));
        const kind = result.exception instanceof LoginError ? result.exception.kind : null;
        if (kind === null || WEB_FALLBACK_KINDS.includes(kind)) setWebLogin(true);
      },
      (reason: unknown) => {
        setLoading(false);
        setMessage(
          reason instanceof Error && reason.message !== '' ? reason.message : tr('登录失败'),
        );
        setWebLogin(true);
      },
    );
  };

  const canSubmit = !loading && email.trim() !== '' && password.trim() !== '';
  /** Kotlin `ZLibraryNodeConfig.domain.ifBlank { ZLibraryNodeManager.DEFAULT_NODE }`。 */
  const webDomain = domain.trim() === '' ? DEFAULT_NODE : domain;

  /** Kotlin L174-186「没有账号？去注册」。 */
  const openRegistration = (): void => {
    void openExternalUrl(`https://${domain}/registration`).then(
      () => {},
      () => showToast(tr('无法打开注册页面'), { kind: 'error' }),
    );
  };

  /** Kotlin L189-217 `ZLibraryWebLoginDialog(... onOutcome = …)`。 */
  const handleWebOutcome = (
    cookies: string | null,
    host: string | null,
    outcomeMessage: string,
  ): void => {
    if (cookies === null || source === null) {
      setMessage(outcomeMessage);
      return;
    }
    setMessage(tr('网页登录成功，正在同步登录状态…'));
    void source
      .login(createLoginCredential({ cookie: cookies, extraData: { domain: host ?? domain } }))
      .then(
        (result) => {
          if (result.kind === 'success') {
            finishSuccess();
            return;
          }
          setMessage(
            result.exception.message !== ''
              ? result.exception.message
              : tr('网页登录成功但会话同步失败，请重试'),
          );
        },
        () => setMessage(tr('网页登录成功但会话同步失败，请重试')),
      );
  };

  return (
    <>
      <WenkuActionSheet
        title={tr('登录 Z-Library')}
        onDismiss={onDismiss}
        dismissEnabled={!loading}
        fitKeyboard
        centerVertically
      >
        {/* Kotlin L124-131 `SourceCredentialFields(...)`（两项都填好且不在 loading）。 */}
        <SourceCredentialFields
          username={email}
          onUsernameChange={(value) => {
            setEmail(value);
            setMessage('');
          }}
          password={password}
          onPasswordChange={(value) => {
            setPassword(value);
            setMessage('');
          }}
          enabled={!loading}
          onSubmit={() => {
            if (!canSubmit) return;
            submit();
          }}
        />
        {saved !== null && email === saved.username && password === saved.password ? (
          <p
            style={{
              margin: 0,
              fontSize: 12,
              lineHeight: '16px',
              color: 'var(--color-medium-gray)',
            }}
          >
            {tr('已从密码箱自动填入账号；登录成功后会自动更新密码箱')}
          </p>
        ) : null}
        {/* Kotlin L139-149：保存到密码箱复选框。 */}
        <label
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            fontSize: 13,
            lineHeight: '18px',
            color: 'var(--color-text)',
          }}
        >
          <input
            type="checkbox"
            checked={saveToVault}
            disabled={loading}
            onChange={(event) => setSaveToVault(event.currentTarget.checked)}
          />
          <span style={{ display: 'flex', flexDirection: 'column' }}>
            <span>{tr('保存到密码箱')}</span>
            <span style={{ fontSize: 12, lineHeight: '16px', color: 'var(--color-medium-gray)' }}>
              {tr('加密保存在本机，升级 App 不会丢')}
            </span>
          </span>
        </label>
        {/* Kotlin L150-156：消息行不过滤内容（成功 / 失败 / 进行中都显示）。 */}
        {message.trim() !== '' ? (
          <p
            className="library-login__message"
            role="status"
            style={{
              margin: 0,
              fontSize: 12,
              lineHeight: '16px',
              color: loading ? 'var(--color-medium-gray)' : 'var(--color-error, #DC2626)',
            }}
          >
            {message}
          </p>
        ) : null}
        {/* Kotlin L157：loading 中的进度条。 */}
        {loading ? (
          <div
            role="progressbar"
            aria-label={tr('登录中')}
            style={{
              height: 4,
              borderRadius: 2,
              overflow: 'hidden',
              background: 'rgba(5,150,105,0.2)',
            }}
          >
            <div
              style={{ width: '40%', height: '100%', background: 'var(--color-primary, #059669)' }}
            />
          </div>
        ) : null}
        <WenkuTextButton
          text={loading ? tr('登录中') : tr('确认登录')}
          onClick={() => {
            if (!canSubmit) return;
            submit();
          }}
          selected
          enabled={canSubmit}
          symbol="Check"
          style={{ width: '100%' }}
        />
        {/* Kotlin L166-173：改用内置网页登录（可过人机验证）。 */}
        <WenkuTextButton
          text={tr('改用内置网页登录（可过人机验证）')}
          onClick={() => {
            setWebLogin(true);
          }}
          enabled={!loading}
          compact
          symbol="Shield"
          style={{ width: '100%' }}
        />
        {/* Kotlin L174-186：没有账号？去注册。 */}
        <WenkuTextButton
          text={tr('没有账号？去注册')}
          onClick={openRegistration}
          enabled={!loading}
          compact
          symbol="External"
          style={{ width: '100%' }}
        />
      </WenkuActionSheet>
      {webLogin ? (
        <ZLibraryWebLoginDialog
          domain={webDomain}
          email={email.trim()}
          password={password}
          onOutcome={handleWebOutcome}
          onDismiss={() => setWebLogin(false)}
        />
      ) : null}
    </>
  );
}
