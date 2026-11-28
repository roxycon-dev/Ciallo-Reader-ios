// @vitest-environment jsdom
/**
 * privacyKotlinCopyContract.test.ts — 密码对话框 / 隐私管理窗口的**文案契约**。
 *
 * 断言方式：**不复制 Kotlin 字面量**，而是用 `androidReference()` 打开 pinned
 * Android 快照，用结构化正则把 Kotlin 里那一句 `tr("…")` **抓出来**，再和 iOS 侧
 * 的常量逐字比较。这样任何一端改文案，另一端立刻红。
 *
 * Kotlin 侧锚点（`tests/reference/android/app/src/main/java/com/example/`）：
 *   ui/privacy/PrivacyWindows.kt
 *     L107  `reset(com.example.i18n.tr("…"))`      ← SETUP/CONFIRM 保存失败
 *     L118  `!pinResult { onPinVerified(pin) } ->` ← VERIFY/CHANGE_OLD 校验失败
 *     L174  `Text(tr("…"))` 副标题（**不分模式**）
 *     L177  `AppIconButton(Icons.Filled.Close, tr("…"), enabled = !busy)`
 *     L184-189 `val status = when { … }` 四段（error / !busy / CONFIRM / else）
 *     L150-178 头部是**一行**：Shield(24dp) + Spacer(10dp) + Column(weight 1f) + Close
 *     L315  `Text(tr("…"))` 管理窗口顶部说明
 *     L318 / L320 `PrivacySwitchRow(tr(title), tr(subtitle), …)`（副标题是常量）
 *     L331  `if (category.isProtected) tr("…") else null`
 *     L325  `Text(tr("…"))` 分类分组标题（`if (categories.isNotEmpty())`）
 *     L339-344 三个底部动作（修改密码 / 关闭隐私模式 / 完成）
 *   data/PrivacyManager.kt
 *     L24 `PIN_LENGTH = 6`；L112-119 PBKDF2WithHmacSHA1 / 120_000 / 256；
 *     L73 `pin_retry_after` 短路；L79-83 `failures >= 5` → +30_000
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import {
  PIN_CLOSE_CONTENT_DESCRIPTION,
  PIN_ERROR_SAVE_FAILED,
  PIN_STATUS_SAVING,
  PIN_STATUS_SLOT_MIN_HEIGHT,
  PIN_STATUS_VERIFYING,
  PIN_SUBTITLE,
  PRIVACY_MANAGE_CATEGORY_HINT_TEXT,
  PRIVACY_MANAGE_FAVORITES_HINT_TEXT,
  PRIVACY_MANAGE_INCOGNITO_HINT_TEXT,
  PRIVACY_MANAGE_LEAD_TEXT,
  PRIVACY_MANAGE_SHELF_GROUP_TITLE,
  pinStatusText,
} from '@ui/components/privacy/PrivacyWindows';

import { androidReference } from '../helpers/androidReference';

const PRIVACY_KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/privacy/PrivacyWindows.kt'),
  'utf8',
);
const MANAGER_KT = readFileSync(
  androidReference('app/src/main/java/com/example/data/PrivacyManager.kt'),
  'utf8',
);

/** 取第一个捕获组；找不到就让断言红（不是静默 undefined）。 */
function capture(pattern: RegExp, label: string): string {
  const match = pattern.exec(PRIVACY_KT);
  expect(match, `Kotlin 里找不到 ${label} —— 源文件结构变了？`).not.toBeNull();
  return (match as RegExpExecArray)[1] as string;
}

describe('PrivacyWindows.kt L107/L118：两类失败文案各自固定', () => {
  it('SETUP/CONFIRM 保存失败 → 「密码保存失败，请重试」（L101-108）', () => {
    // 结构化锚点：`if (saved) { … } else { … reset(tr("…")) … }`
    const saved = capture(/if \(saved\) \{[\s\S]*?\} else \{[\s\S]*?reset\(com\.example\.i18n\.tr\("([^"]*)"\)\)/, 'L107 保存失败文案');
    expect(PIN_ERROR_SAVE_FAILED).toBe(saved);
    // Kotlin 的失败分支还会把 stage 退回 SETUP（首次）或 CHANGE_NEW（改密）
    expect(PRIVACY_KT).toContain('stage = if (previous == null) PinEntryMode.SETUP else PinEntryMode.CHANGE_NEW');
  });

  it('VERIFY/CHANGE_OLD 校验失败 → 「密码错误，请重试」（L117-119）', () => {
    const wrong = capture(/!pinResult \{ onPinVerified\(pin\) \} -> \{[\s\S]*?reset\(com\.example\.i18n\.tr\("([^"]*)"\)\)/, 'L118 校验失败文案');
    expect(wrong).toBe('密码错误，请重试');
    // 校验抛异常与返回 false 在 Kotlin 里是同一类（`pinResult` 吞异常 → false），
    // 所以 iOS 侧的 catch 分支必须复用**同一个**失败态。
    expect(PRIVACY_KT).toContain('private suspend fun pinResult(action: suspend () -> Boolean): Boolean = try {');
  });
});

describe('PrivacyWindows.kt L174/L177/L184-189：对话框的副标题、关闭键与状态行', () => {
  it('副标题对**所有**模式都是同一句「6 位数字密码」（没有 when）', () => {
    const subtitle = capture(/Text\(title, style = MaterialTheme\.typography\.titleLarge, fontWeight = FontWeight\.SemiBold\)\s*\n\s*Text\(tr\("([^"]*)"\)/, 'L174 副标题');
    expect(PIN_SUBTITLE).toBe(subtitle);
    // 反证：Kotlin 里没有出现过任何「6 位数字 · …」这种分模式副标题
    expect(PRIVACY_KT).not.toContain('6 位数字 · ');
  });

  it('关闭键 contentDescription = 「关闭面板」且 busy 时禁用（L177）', () => {
    const label = capture(/AppIconButton\(Icons\.Filled\.Close, tr\("([^"]*)"\), onClick = close, enabled = !busy\)/, 'L177 关闭键');
    expect(PIN_CLOSE_CONTENT_DESCRIPTION).toBe(label);
    expect(PRIVACY_KT).toContain('enabled = !busy');
  });

  it('状态行四段 when：error → !busy → CONFIRM（正在保存…）→ else（正在验证…）', () => {
    expect(PRIVACY_KT).toContain('val status = when {');
    expect(PRIVACY_KT).toContain('error != null -> error.orEmpty()');
    expect(PRIVACY_KT).toContain('!busy -> ""');
    const saving = capture(/stage == PinEntryMode\.CONFIRM -> tr\("([^"]*)"\)/, 'L187 保存中文案');
    const verifying = capture(/stage == PinEntryMode\.CONFIRM -> tr\("[^"]*"\)\s*\n\s*else -> tr\("([^"]*)"\)/, 'L188 验证中文案');
    expect(PIN_STATUS_SAVING).toBe(saving);
    expect(PIN_STATUS_VERIFYING).toBe(verifying);
    // 纯函数逐段复刻
    expect(pinStatusText('密码错误，请重试', false, 'VERIFY')).toBe('密码错误，请重试');
    expect(pinStatusText(null, false, 'VERIFY')).toBe('');
    expect(pinStatusText(null, true, 'CONFIRM')).toBe(saving);
    expect(pinStatusText(null, true, 'VERIFY')).toBe(verifying);
    expect(pinStatusText(null, true, 'CHANGE_OLD')).toBe(verifying);
    expect(pinStatusText(null, true, 'SETUP')).toBe(verifying);
  });

  it('状态行的容器是 heightIn(min = 26.dp)（L181），不是固定 16dp', () => {
    expect(PRIVACY_KT).toContain('Box(Modifier.fillMaxWidth().heightIn(min = 26.dp).padding(vertical = 4.dp)');
    expect(PIN_STATUS_SLOT_MIN_HEIGHT).toBe(26);
  });

  it('头部是**一行**（Shield 24dp + Spacer 10dp + Column(weight 1f) + Close），不是上下堆叠', () => {
    expect(PRIVACY_KT).toContain('WenkuIcon(WenkuSymbol.Shield, size = 24.dp, tint = colors.primary, entrance = false)');
    expect(PRIVACY_KT).toContain('Spacer(Modifier.width(10.dp))');
    expect(PRIVACY_KT).toContain('modifier = Modifier.weight(1f),');
    // 盾牌只在非紧凑模式出现
    expect(PRIVACY_KT).toContain('if (!compact) {');
  });
});

describe('PrivacyWindows.kt L315-344：管理窗口文案（三条副标题都是常量）', () => {
  it('顶部说明 = 「密码保护与无痕阅读」（L315）', () => {
    const lead = capture(/WenkuActionSheet\(tr\("隐私模式"\), onDismiss, fitKeyboard = true, requestDismiss = requestDismiss\) \{\s*\n\s*Text\(tr\("([^"]*)"\)/, 'L315 顶部说明');
    expect(PRIVACY_MANAGE_LEAD_TEXT).toBe(lead);
  });

  it('两个开关行的副标题是**常量**，不随开关态变化（L318 / L320）', () => {
    const rows = [...PRIVACY_KT.matchAll(/PrivacySwitchRow\(com\.example\.i18n\.tr\("([^"]*)"\), com\.example\.i18n\.tr\("([^"]*)"\),/g)];
    expect(rows).toHaveLength(2);
    expect(rows[0]?.[1]).toBe('无痕浏览');
    expect(PRIVACY_MANAGE_INCOGNITO_HINT_TEXT).toBe(rows[0]?.[2]);
    expect(rows[1]?.[1]).toBe('「我喜欢的」需要密码');
    expect(PRIVACY_MANAGE_FAVORITES_HINT_TEXT).toBe(rows[1]?.[2]);
    // 反证：Kotlin 没有「已开启 · …」「开启后…」这类分支副标题
    expect(PRIVACY_KT).not.toContain('已开启 · ');
    expect(PRIVACY_KT).not.toContain('开启后');
  });

  it('受保护分类行的副标题 = 「验证密码后显示 · 无痕阅读」，未受保护时为 null（L331）', () => {
    const hint = capture(/PrivacySwitchRow\(category\.name, if \(category\.isProtected\) tr\("([^"]*)"\) else null,/, 'L331 分类副标题');
    expect(PRIVACY_MANAGE_CATEGORY_HINT_TEXT).toBe(hint);
  });

  it('分类分组标题「书架分类」，仅 categories 非空时渲染（L324-338）', () => {
    const title = capture(/if \(categories\.isNotEmpty\(\)\) \{\s*\n\s*Text\(tr\("([^"]*)"\)/, 'L325 分组标题');
    expect(PRIVACY_MANAGE_SHELF_GROUP_TITLE).toBe(title);
  });

  it('三个底部动作：修改密码 / 关闭隐私模式 / 完成（L339-344）', () => {
    expect(PRIVACY_KT).toContain('WenkuTextButton(tr("修改密码"), onChangePin, Modifier.fillMaxWidth(), enabled = privacyModeEnabled,');
    expect(PRIVACY_KT).toContain('WenkuTextButton(tr("关闭隐私模式"), onDisablePrivacy, Modifier.fillMaxWidth(), enabled = privacyModeEnabled,');
    expect(PRIVACY_KT).toContain('WenkuTextButton(tr("完成"), paperDismiss {}, Modifier.fillMaxWidth(), selected = true,');
  });

  it('两个开关行共用一个 WenkuContentPanel（行距 12dp，L316-323）', () => {
    expect(PRIVACY_KT).toContain('Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {');
  });
});

describe('PrivacyManager.kt：对话框背后存的到底是什么', () => {
  it('6 位数字 PIN；PBKDF2WithHmacSHA1 / 120_000 迭代 / 256 bit；盐 16 字节', () => {
    expect(MANAGER_KT).toContain('private const val PIN_LENGTH = 6');
    expect(MANAGER_KT).toContain('PBEKeySpec(pin.toCharArray(), bytes, 120_000, 256)');
    expect(MANAGER_KT).toContain('SecretKeyFactory.getInstance("PBKDF2WithHmacSHA1")');
    expect(MANAGER_KT).toContain('val bytes = ByteArray(16)');
    expect(MANAGER_KT).toContain('fun isValidPin(pin: String): Boolean = pin.length == PIN_LENGTH && pin.all { it in \'0\'..\'9\' }');
  });

  it('失败计数在第 5 次锁 30s，成功即清零；锁定期内连正确 PIN 也短路', () => {
    expect(MANAGER_KT).toContain('if (System.currentTimeMillis() < prefs.getLong("pin_retry_after", 0)) return false');
    expect(MANAGER_KT).toContain('val failures = prefs.getInt("pin_failures", 0) + 1');
    expect(MANAGER_KT).toContain('.putLong("pin_retry_after", if (failures >= 5) System.currentTimeMillis() + 30_000 else 0)');
    expect(MANAGER_KT).toContain('val editor = prefs.edit().putInt("pin_failures", 0).putLong("pin_retry_after", 0)');
  });

  it('旧 SHA-256 盐哈希只在验证成功后升级到 PBKDF2（L86）', () => {
    expect(MANAGER_KT).toContain('if (!modern) editor.putString(KEY_PIN_HASH, derivePin(pin, salt)).putInt("pin_kdf_version", 1)');
  });
});
