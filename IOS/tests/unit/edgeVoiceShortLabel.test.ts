import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

import { androidReference } from '../helpers/androidReference';
import { NetworkSpeech } from '@core/data/networkSpeech';

/**
 * `NetworkSpeech.kt` 1.6.11 的「Edge 音色名只保留拉丁短名」修复。
 *
 * 上游 commit `4d96a74f` 的说明是「音色选择改为独立全屏列表，音色名只保留拉丁短名
 * （修复选择音色乱码）」。同一提交里 `NetworkSpeech.kt:57-68` 把
 * `label = FriendlyName` 换成四步回退链：
 *
 *     val candidate = friendly.removePrefix("Microsoft ").substringBefore(" Online").trim()
 *     val latin = candidate.filter { it.code < 0x0250 || it in "·- " }.trim()
 *     val short = latin.ifBlank { name.removeSuffix("Neural").substringAfter(locale + "-", name).trim() }
 *                 .ifBlank { name }
 *     EdgeVoice(name, locale, short)
 *
 * 为什么必须钉住：`FriendlyName` 形如
 * `Microsoft Xiaoxiao Online (Natural) - Chinese (Mainland)`，
 * 直接当 label 会在窄面板里换行被截断；而本地化名字（`云希`）在部分平台渲染成方框，
 * 用户看到的就是"乱码"。这条测试用真实响应形状验算整条回退链。
 */

const KT = readFileSync(
  androidReference('app/src/main/java/com/example/data/NetworkSpeech.kt'),
  'utf8',
);

/** 造一个最小 `NetworkSpeech`，只要 `voices()` 能跑。 */
function speechWith(entries: readonly Record<string, unknown>[]): NetworkSpeech {
  const body = new TextEncoder().encode(JSON.stringify(entries));
  const http = {
    async request(): Promise<{ status: number; headers: Record<string, string>; body: Uint8Array; url: string }> {
      return { status: 200, headers: {}, body, url: 'https://example.invalid/voices' };
    },
  };
  return new NetworkSpeech({
    http: http as never,
    webSocket: {} as never,
  });
}

describe('NetworkSpeech.kt：音色 label 的四步回退链（1.6.11 修「选择音色乱码」）', () => {
  it('Kotlin 原文逐字（回退链的每一步都在）', () => {
    expect(KT).toContain('val candidate = friendly.removePrefix("Microsoft ")');
    expect(KT).toContain('.substringBefore(" Online").trim()');
    expect(KT).toContain('val latin = candidate.filter { it.code < 0x0250 || it in "·- " }.trim()');
    expect(KT).toContain('val short = latin.ifBlank {');
    expect(KT).toContain('name.removeSuffix("Neural").substringAfter(locale + "-", name).trim()');
    expect(KT).toContain('add(EdgeVoice(name, locale, short))');
  });

  it('FriendlyName 被裁成拉丁短名（去掉 Microsoft 前缀与 Online 后缀）', async () => {
    const speech = speechWith([
      {
        ShortName: 'en-US-EmmaMultilingualNeural',
        Locale: 'en-US',
        FriendlyName: 'Microsoft EmmaMultilingual Online (Natural) - English (United States)',
      },
    ]);
    const voices = await speech.voices();
    expect(voices).toHaveLength(1);
    // 不是整串 FriendlyName，也不是「Microsoft EmmaMultilingual Online」
    expect(voices[0]?.label).toBe('EmmaMultilingual');
  });

  it('本地化名字（非拉丁）回退到 ShortName 的拉丁部分 —— 这正是「乱码」的来源', async () => {
    const speech = speechWith([
      {
        ShortName: 'zh-CN-YunxiNeural',
        Locale: 'zh-CN',
        // FriendlyName 的中文部分是全角汉字：直接当 label 会在部分平台渲染成方框
        FriendlyName: 'Microsoft 云希 Online (Natural) - Chinese (Mainland)',
      },
    ]);
    const voices = await speech.voices();
    // candidate = "云希"（去掉前缀与 Online 后）
    // latin = ""（`云希` 的码点都 >= 0x0250 且不是 ·- 空格）
    // 于是回退到 name.removeSuffix("Neural").substringAfter("zh-CN-") = "Yunxi"
    expect(voices[0]?.label).toBe('Yunxi');
    expect(voices[0]?.label).not.toContain('云');
  });

  it('候选里混着拉丁与全角时，只留拉丁部分', async () => {
    const speech = speechWith([
      {
        ShortName: 'ja-JP-NanamiNeural',
        Locale: 'ja-JP',
        FriendlyName: 'Microsoft Nanami七海 Online (Natural) - Japanese (Japan)',
      },
    ]);
    const voices = await speech.voices();
    // candidate = "Nanami七海" → latin = "Nanami"
    expect(voices[0]?.label).toBe('Nanami');
  });

  it('回退链最后一级是 ShortName 原值（`ifBlank { name }`）', () => {
    // 这一级在真实响应里很难构造（要求 candidate 全是非拉丁、且 ShortName 去掉 locale
    // 前缀后为空，而 `EDGE_VOICE_NAME_PATTERN` 又要求 ShortName 以 Neural 结尾），
    // 所以只钉 Kotlin 原文里有这一级 —— 它不是死代码，是 `short` 为空的唯一出路。
    expect(KT).toContain('}.ifBlank { name }');
    expect(KT).toContain('add(EdgeVoice(name, locale, short))');
  });

  it('没有 FriendlyName 时用 ShortName 走同一条回退链', async () => {
    const speech = speechWith([
      { ShortName: 'de-DE-KatjaNeural', Locale: 'de-DE' },
    ]);
    const voices = await speech.voices();
    // friendly 缺省 = name = "de-DE-KatjaNeural"
    // candidate 无 "Microsoft " 前缀、无 " Online" → "de-DE-KatjaNeural"
    // latin 保留（都是拉丁 + 连字符）→ "de-DE-KatjaNeural"
    expect(voices[0]?.label).toBe('de-DE-KatjaNeural');
  });

  it('ShortName 与 Locale 不匹配的音色被跳过（L56 的过滤条件）', async () => {
    const speech = speechWith([
      { ShortName: 'en-US-AriaNeural', Locale: 'zh-CN', FriendlyName: 'Microsoft Aria Online' },
    ]);
    expect(await speech.voices()).toEqual([]);
  });
});
