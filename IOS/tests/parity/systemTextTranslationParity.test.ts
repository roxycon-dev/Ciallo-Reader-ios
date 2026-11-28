/**
 * systemTextTranslationParity.test.ts —— `mangatranslate/SystemTextTranslation.kt`（1.6.8，94 行）。
 *
 * 这是「AI → 系统翻译 → 免 Key 在线翻译」的**中间档**。三条只在边界上才暴露的语义：
 *   ① 1800ms 的等待上限（超过就落到下一档）；
 *   ② 目标语言必须是 `zh` + `addLikelySubtags(...).script == "Hans"` —— `zh-Hant`（繁体）
 *      不算可用，否则「翻译成中文」会翻出繁体；
 *   ③ 逐条 `STATUS_SUCCESS` + `.trim()`，**全批皆空返回 `null`**（不是一串空串）。
 *
 * Web 侧没有 `android.view.translation`：`systemTranslationPrecondition` 在
 * `platformSupportsSystemTranslation = false` 时恒为 false —— 这一档永远跳过，
 * 不伪造假翻译。
 */
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  SYSTEM_TRANSLATION_CAPABILITY_TTL_MS,
  SYSTEM_TRANSLATION_INITIAL_CHECKED_AT,
  SYSTEM_TRANSLATION_ON_DEVICE_STATE,
  SYSTEM_TRANSLATION_STATUS_SUCCESS,
  SYSTEM_TRANSLATION_TARGET_LANGUAGE,
  SYSTEM_TRANSLATION_TARGET_SCRIPT,
  SYSTEM_TRANSLATION_TIMEOUT_MS,
  SYSTEM_TRANSLATION_VALUE_STATUS_SUCCESS,
  pickSystemTranslationCapability,
  shouldRefreshSystemTranslationCapabilities,
  systemTranslationPrecondition,
  systemTranslationResult,
} from '@core/mangatranslate/systemTextTranslation';

import { androidReference } from '../helpers/androidReference';

const KT = readFileSync(
  androidReference('app/src/main/java/com/example/mangatranslate/SystemTextTranslation.kt'),
  'utf8',
);

describe('SystemTextTranslation.kt：两个闸门', () => {
  it('L30 `SDK_INT < S || texts.isEmpty()` → null；L32 1800ms 超时', () => {
    expect(KT).toContain('if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S || texts.isEmpty()) return null');
    expect(KT).toContain('withTimeoutOrNull(1_800L) { translateOnDevice(texts, sourceLanguage) }');
    expect(SYSTEM_TRANSLATION_TIMEOUT_MS).toBe(1800);

    expect(systemTranslationPrecondition(true, ['a'])).toBe(true);
    // Web：platformSupportsSystemTranslation 恒 false → 这一档永远跳过
    expect(systemTranslationPrecondition(false, ['a'])).toBe(false);
    expect(systemTranslationPrecondition(true, [])).toBe(false);
  });

  it('L53-54 能力表缓存 60 秒，初值 -60_000 保证第一次必刷', () => {
    expect(KT).toContain('private var checkedAt = -60_000L');
    expect(KT).toContain('if (now - checkedAt >= 60_000L) {');
    expect(SYSTEM_TRANSLATION_CAPABILITY_TTL_MS).toBe(60_000);
    expect(SYSTEM_TRANSLATION_INITIAL_CHECKED_AT).toBe(-60_000);

    // 第一次（now = 0，checkedAt = -60000）→ 0 - (-60000) = 60000 >= 60000 → 刷新
    expect(shouldRefreshSystemTranslationCapabilities(0, SYSTEM_TRANSLATION_INITIAL_CHECKED_AT)).toBe(true);
    expect(shouldRefreshSystemTranslationCapabilities(59_999, 0)).toBe(false);
    expect(shouldRefreshSystemTranslationCapabilities(60_000, 0)).toBe(true);
    expect(shouldRefreshSystemTranslationCapabilities(60_001, 0)).toBe(true);
  });
});

describe('SystemTextTranslation.kt：模型对筛选', () => {
  const capability = (over: Partial<Parameters<typeof pickSystemTranslationCapability>[0][number]> = {}) => ({
    state: SYSTEM_TRANSLATION_ON_DEVICE_STATE,
    sourceLanguage: 'ja',
    targetLanguage: 'zh',
    targetScript: 'Hans',
    ...over,
  });

  it('L55-59 四条判据逐字（`STATE_ON_DEVICE` / source 语言 / target `zh` / script `Hans`）', () => {
    expect(KT).toContain('it.state == TranslationCapability.STATE_ON_DEVICE &&');
    expect(KT).toContain('it.sourceSpec.locale.language == sourceLanguage &&');
    expect(KT).toContain('it.targetSpec.locale.language == "zh" &&');
    expect(KT).toContain('ULocale.addLikelySubtags(it.targetSpec.locale).script == "Hans"');
    expect(SYSTEM_TRANSLATION_ON_DEVICE_STATE).toBe('STATE_ON_DEVICE');
    expect(SYSTEM_TRANSLATION_TARGET_LANGUAGE).toBe('zh');
    expect(SYSTEM_TRANSLATION_TARGET_SCRIPT).toBe('Hans');
  });

  it('只有简中 + 同源语言 + 已装到设备 才算可用', () => {
    expect(pickSystemTranslationCapability([capability()], 'ja')).toEqual(capability());
    // 繁体不算
    expect(pickSystemTranslationCapability([capability({ targetScript: 'Hant' })], 'ja')).toBeNull();
    // 目标不是 zh 不算
    expect(pickSystemTranslationCapability([capability({ targetLanguage: 'en' })], 'ja')).toBeNull();
    // 源语言不符不算
    expect(pickSystemTranslationCapability([capability()], 'ko')).toBeNull();
    // 不在设备上（要下载）不算
    expect(pickSystemTranslationCapability([capability({ state: 'STATE_DOWNLOADABLE' })], 'ja')).toBeNull();
    // 第一个不匹配就继续找（`firstOrNull`）
    expect(
      pickSystemTranslationCapability([capability({ targetScript: 'Hant' }), capability({ sourceLanguage: 'en' })], 'en'),
    ).toEqual(capability({ sourceLanguage: 'en' }));
    expect(pickSystemTranslationCapability([], 'ja')).toBeNull();
  });
});

describe('SystemTextTranslation.kt：响应归并', () => {
  it('L78-87 逐条取 STATUS_SUCCESS 并 trim，全批皆空 → null', () => {
    expect(KT).toContain('if (response.translationStatus == TranslationResponse.TRANSLATION_STATUS_SUCCESS) {');
    expect(KT).toContain('.takeIf { it.statusCode == TranslationResponseValue.STATUS_SUCCESS }');
    expect(KT).toContain('.text?.toString()?.trim().orEmpty()');
    expect(KT).toContain('.takeIf { it.any(String::isNotBlank) }');
    expect(SYSTEM_TRANSLATION_STATUS_SUCCESS).toBe('TRANSLATION_STATUS_SUCCESS');
    expect(SYSTEM_TRANSLATION_VALUE_STATUS_SUCCESS).toBe('STATUS_SUCCESS');

    const ok = (text: string) => ({ statusCode: 'STATUS_SUCCESS', text });
    const bad = { statusCode: 'STATUS_FAILED', text: 'x' };

    expect(systemTranslationResult('TRANSLATION_STATUS_SUCCESS', [ok(' 你好 '), ok('再见')], 2)).toEqual([
      '你好',
      '再见',
    ]);
    // 单条失败 → 该条空串，但整批仍有非空 → 返回数组
    expect(systemTranslationResult('TRANSLATION_STATUS_SUCCESS', [ok('你好'), bad], 2)).toEqual(['你好', '']);
    // 缺失的槽位 → 空串
    expect(systemTranslationResult('TRANSLATION_STATUS_SUCCESS', [ok('你好')], 2)).toEqual(['你好', '']);
    // 全批皆空 → null（不是 ['','']，否则上层会以为成功）
    expect(systemTranslationResult('TRANSLATION_STATUS_SUCCESS', [bad, bad], 2)).toBeNull();
    expect(systemTranslationResult('TRANSLATION_STATUS_SUCCESS', [ok('   '), ok('')], 2)).toBeNull();
    // 整体状态失败 → null
    expect(systemTranslationResult('TRANSLATION_STATUS_FAILED', [ok('你好')], 1)).toBeNull();
    // 空请求 → null
    expect(systemTranslationResult('TRANSLATION_STATUS_SUCCESS', [], 0)).toBeNull();
  });
});
