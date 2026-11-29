/**
 * libraryLoginDialogParity.test.ts —— `library/LibraryLoginDialog.kt`（1.6.11，218 行）
 *                                  + `ui/source/ZLibraryLoginDialog.kt` L202-245 `SourceCredentialFields`。
 *
 * 1.6.11 把登录逻辑从「书库页 / 书源管理各自内联」收进弹窗本身，并新增密码箱与网页登录兜底：
 *   · `WenkuActionSheet(..., dismissEnabled = !loading, fitKeyboard = true, centerVertically = true)`；
 *   · 可提交判定不再有 `val canSubmit`，内联成
 *     `if (!loading && email.isNotBlank() && password.isNotBlank()) { keyboard?.hide(); submit() }`；
 *   · 提交在弹窗里发 `src.login(LoginCredential(username = email.trim(), password = password))`；
 *   · 「保存到密码箱」+ 自动填入；「改用内置网页登录（可过人机验证）」；
 *   · 「没有账号？去注册」仍然读 `ZLibraryNodeConfig.domain`。
 *
 * 端口只有一份实现：`src/ui/library/LibraryLoginDialog.tsx`，由
 * `LibraryPage`（L1039-1050）与 `SourceManagementPage`（L654-665）共同挂载。
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { androidReference } from '../helpers/androidReference';

function kt(rel: string): string {
  return readFileSync(androidReference(`app/src/main/java/com/example/${rel}`), 'utf8');
}

const KOTLIN = kt('library/LibraryLoginDialog.kt');
const FIELDS = kt('ui/source/ZLibraryLoginDialog.kt');
const PAGE = readFileSync('src/ui/pages/LibraryPage.tsx', 'utf8');
const SOURCE_PAGE = readFileSync('src/ui/pages/SourceManagementPage.tsx', 'utf8');
const SHARED = readFileSync('src/ui/library/LibraryLoginDialog.tsx', 'utf8');

describe('LibraryLoginDialog.kt 1.6.11 登录面板', () => {
  it('标题 / 可关闭 / 键盘适配 / 垂直居中', () => {
    expect(KOTLIN).toContain('tr("登录 Z-Library"),');
    expect(KOTLIN).toContain('dismissEnabled = !loading,');
    expect(KOTLIN).toContain('fitKeyboard = true,');
    expect(KOTLIN).toContain('centerVertically = true,');
    // 两个宿主都改用同一份实现，不再各自内联一套弹窗。
    expect(PAGE).toContain('<LibraryLoginDialog');
    expect(SOURCE_PAGE).toContain('<LibraryLoginDialog');
    expect(SHARED).toContain("title={tr('登录 Z-Library')}");
    expect(SHARED).toContain('dismissEnabled={!loading}');
    expect(SHARED).toContain('centerVertically');
    expect(PAGE).not.toContain('props.onLogin');
  });

  it('可提交判定内联（不再有 `val canSubmit`）', () => {
    expect(KOTLIN).not.toContain('val canSubmit = ');
    expect(KOTLIN).toContain(
      '{ if (!loading && email.isNotBlank() && password.isNotBlank()) { keyboard?.hide(); submit() } },',
    );
    expect(KOTLIN).toContain('enabled = !loading && email.isNotBlank() && password.isNotBlank(),');
    expect(SHARED).toContain(
      "const canSubmit = !loading && email.trim() !== '' && password.trim() !== '';",
    );
    expect(SHARED).toContain('enabled={canSubmit}');
  });

  it('提交在弹窗内完成，不再回调 onLogin', () => {
    expect(KOTLIN).toContain('fun submit() {');
    expect(KOTLIN).toContain('src.login(LoginCredential(username = email.trim(), password = password))');
    expect(KOTLIN).not.toContain('onLogin(email, password');
    expect(SHARED).toContain('source.login(createLoginCredential({ username: email.trim(), password }))');
  });

  it('message 非空白才显示；loading 时显示进度条与「登录中」', () => {
    expect(KOTLIN).toContain('if (message.isNotBlank()) {');
    expect(KOTLIN).toContain('if (loading) LinearProgressIndicator(Modifier.fillMaxWidth())');
    expect(KOTLIN).toContain('if (loading) tr("登录中") else tr("确认登录")');
    expect(SHARED).toContain("message.trim() !== ''");
    expect(SHARED).toContain("loading ? tr('登录中') : tr('确认登录')");
    expect(SHARED).toContain('role="progressbar"');
  });

  it('密码箱：自动填入 + 成功后按需写回', () => {
    expect(KOTLIN).toContain('var saveToVault by remember(source?.id) { mutableStateOf(true) }');
    expect(KOTLIN).toContain('fun finishSuccess() {');
    expect(KOTLIN).toContain('CredentialVault.save(');
    expect(KOTLIN).toContain('tr("保存到密码箱")');
    expect(KOTLIN).toContain('tr("已从密码箱自动填入账号；登录成功后会自动更新密码箱")');
    expect(SHARED).toContain('vault.get(');
    expect(SHARED).toContain('vault.save({');
    expect(SHARED).toContain("tr('保存到密码箱')");
    expect(SHARED).toContain("tr('已从密码箱自动填入账号；登录成功后会自动更新密码箱')");
  });

  it('注册：地址来自 ZLibraryNodeConfig.domain，失败 toast「无法打开注册页面」', () => {
    expect(KOTLIN).toContain('val url = "https://${ZLibraryNodeConfig.domain}/registration"');
    expect(KOTLIN).toContain('onFailure {');
    expect(KOTLIN).toContain('tr("无法打开注册页面")');
    expect(SHARED).toContain('`https://${domain}/registration`');
    expect(SHARED).toContain("showToast(tr('无法打开注册页面'), { kind: 'error' })");
    // 换节点后必须跟着走：不能再出现写死的 z-library.sk
    expect(SHARED).not.toContain("'https://z-library.sk/registration'");
  });

  it('内置接口失败时自动切到内置网页登录', () => {
    expect(KOTLIN).toContain('tr("改用内置网页登录（可过人机验证）"),');
    expect(KOTLIN).toContain('if (webLogin) {');
    expect(KOTLIN).toContain('ZLibraryWebLoginDialog(');
    expect(SHARED).toContain("tr('改用内置网页登录（可过人机验证）')");
    expect(SHARED).toContain('<ZLibraryWebLoginDialog');
    expect(SHARED).toContain('setWebLogin(true)');
  });
});

/**
 * `LibraryLoginDialog.kt` L124 与 `ZLibraryLoginDialog.kt` L227 调的是**同一个**
 * `SourceCredentialFields`。端口在两处共用
 * `@ui/components/source/SourceCredentialFields`，因此下面这几条断言落在组件上，
 * 页面只负责传 `enabled` / `onSubmit`。
 */
const COMPONENT = readFileSync('src/ui/components/source/SourceCredentialFields.tsx', 'utf8');

describe('ZLibraryLoginDialog.kt L202-245 SourceCredentialFields', () => {
  it('两个字段的标签、Email/Password 键盘类型与 IME 动作', () => {
    expect(FIELDS).toContain('label = { Text(tr("邮箱 / 账号")) }');
    expect(FIELDS).toContain('label = { Text(tr("密码")) }');
    expect(FIELDS).toContain('keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email, imeAction = ImeAction.Next)');
    expect(FIELDS).toContain('keyboardActions = KeyboardActions(onDone = { onSubmit() })');
    expect(COMPONENT).toContain("tr(SOURCE_CREDENTIAL_LABEL_USERNAME)");
    expect(COMPONENT).toContain("tr(SOURCE_CREDENTIAL_LABEL_PASSWORD)");
    expect(COMPONENT).toContain('type="email"');
    expect(COMPONENT).toContain('inputMode="email"');
    expect(COMPONENT).toContain("autoComplete=\"username\"");
    expect(COMPONENT).toContain("autoComplete=\"current-password\"");
  });

  it('enabled = !loading 传进两个输入框', () => {
    expect(FIELDS).toContain('enabled = enabled,');
    // 组件里三处（账号框 / 密码框 / 眼睛按钮）都以 `!props.enabled` 取反
    expect(COMPONENT.split('disabled={!props.enabled}')).toHaveLength(4);
    // 两处调用点都传 `!loading`
    expect(SHARED).toContain('enabled={!loading}');
    expect(readFileSync('src/ui/components/source/ZLibraryLoginDialog.tsx', 'utf8')).toContain('enabled={!loading}');
  });

  it('密码可见性开关：VisualTransformation.None ↔ PasswordVisualTransformation', () => {
    expect(FIELDS).toContain('visualTransformation = if (passwordVisible) VisualTransformation.None else PasswordVisualTransformation()');
    expect(FIELDS).toContain('if (passwordVisible) tr("隐藏密码") else tr("显示密码")');
    expect(COMPONENT).toContain("type={passwordVisible ? 'text' : 'password'}");
    expect(COMPONENT).toContain('tr(passwordVisible ? SOURCE_CREDENTIAL_HIDE_PASSWORD : SOURCE_CREDENTIAL_SHOW_PASSWORD)');
    expect(COMPONENT).toContain('const [passwordVisible, setPasswordVisible] = useState(false);');
  });

  it('两处调用点共用同一份实现（面板里不再各写一遍输入框）', () => {
    expect(SHARED).toContain("import { SourceCredentialFields } from '@ui/components/source/SourceCredentialFields';");
    expect(SHARED).toContain('<SourceCredentialFields');
    expect(PAGE).toContain("import { LibraryLoginDialog } from '@ui/library/LibraryLoginDialog';");
    expect(SOURCE_PAGE).toContain("import { LibraryLoginDialog } from '@ui/library/LibraryLoginDialog';");
    // 负断言：面板不再自己画 label / 眼睛按钮
    expect(SHARED).not.toContain('lib-login__field');
    expect(SHARED).not.toContain('lib-login__reveal');
    expect(SHARED).not.toContain('passwordVisible');
  });
});
