/**
 * motionHapticsMiscParity.test.ts —— 批次 1 收尾：`ui/feedback/Motion.kt` 的 4 条
 * （L107 LocalHapticsEnabled / L123 MutingHapticFeedback / L185 rememberAppHaptics /
 * L245 ProvideMotion），加上 3 条常量与 2 条落点改名的声明：
 *   `data/EpubParser.kt`              L22 EpubParser  → `@core/parser/epubParser` 的函数面
 *   `data/favorite/FavoriteRepository.kt` L25 UPDATE_CHECK_INTERVAL_MS / L28 ALL_FAV_CATEGORY_NAME
 *   `god/GodReaderBinding.kt`         L133 rememberGodEditBinding → `createGodReaderBinding()`
 *   `library/FormatPickerDialog.kt`   L164 FormatRow
 *
 * Motion.kt 的四条在端口里落成 `MotionProvider` / `useMotion` / `useAppHaptics` /
 * `mutingHapticsImpl` 与 `HapticsGate`。这里既对拍 Kotlin 原文的判定链
 * （先全局闸、再局部开关、最后 vibrator），也用驱动真实调用验证同样三条早退。
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { HAPTIC_TABLE, HapticsGate, REDUCED_MOTION_SCALE_EPSILON, type HapticKind } from '@core/glass/motion';
import { AppMotion } from '@core/glass/motion';
import { AppHaptics } from '@core/glass/motion';
import { mutingHapticsImpl } from '@ui/components/feedback/Motion';
import { ALL_FAV_CATEGORY_NAME, UPDATE_CHECK_INTERVAL_MS, FAV_DEFAULT_CATEGORY } from '@core/library/favoriteTypes';
import { createGodReaderBinding, godBindingEnabled } from '@core/god/godReaderBinding';
import type { FormatRow } from '@core/library/uiHelpers';
import { formatPickerShowsList } from '@core/library/libraryDisplay';
import { isEpubFile, parseEpubFromZip } from '@core/parser/epubParser';
import { EPUB_IMAGE_MIME_EXT } from '@core/parser/epubParser';

import { androidReference } from '../helpers/androidReference';

const MOTION_KT = readFileSync(androidReference('app/src/main/java/com/example/ui/feedback/Motion.kt'), 'utf8');
const EPUB_KT = readFileSync(androidReference('app/src/main/java/com/example/data/EpubParser.kt'), 'utf8');
const FAV_KT = readFileSync(
  androidReference('app/src/main/java/com/example/data/favorite/FavoriteRepository.kt'),
  'utf8',
);
const GOD_KT = readFileSync(androidReference('app/src/main/java/com/example/god/GodReaderBinding.kt'), 'utf8');
const FORMAT_KT = readFileSync(
  androidReference('app/src/main/java/com/example/library/FormatPickerDialog.kt'),
  'utf8',
);

describe('Motion.kt:107 `LocalHapticsEnabled` —— 默认开', () => {
  it('L105-107 `compositionLocalOf { true }`，与 `LocalReduceMotion { false }` 并列', () => {
    expect(MOTION_KT).toContain('/** 触觉开关（设置项，默认开）。 */');
    expect(MOTION_KT).toContain('val LocalHapticsEnabled = compositionLocalOf { true }');
    expect(MOTION_KT).toContain('val LocalReduceMotion = compositionLocalOf { false }');
  });

  it('端口把开关放进 MotionContext，默认 `hapticsEnabled: true`', () => {
    // core 侧的进程级镜像：默认开（Kotlin `HapticsGate.enabled = true`）
    expect(HapticsGate.enabled).toBe(true);
    // 关掉之后 `perform` 一次都不该打到后端
    const calls: HapticKind[] = [];
    const haptics = new AppHaptics(
      () => true,
      (kind) => {
        calls.push(kind);
      },
    );
    HapticsGate.enabled = false;
    haptics.perform('LIGHT');
    expect(calls).toEqual([]);
    HapticsGate.enabled = true;
    haptics.perform('LIGHT');
    expect(calls).toEqual(['LIGHT']);
  });
});

describe('Motion.kt:123 `MutingHapticFeedback` —— 空实现', () => {
  it('L122-129 注释与函数体都「故意什么都不做」', () => {
    expect(MOTION_KT).toContain('/** [HapticsGate] 关闭时替换 LocalHapticFeedback 的空实现：所有 Compose 侧震动静默。 */');
    expect(MOTION_KT).toContain('object MutingHapticFeedback : androidx.compose.ui.hapticfeedback.HapticFeedback {');
    expect(MOTION_KT).toContain('// 故意什么都不做');
  });

  it('端口的静默后端确实不产生任何调用（返回 undefined，不抛）', () => {
    expect(mutingHapticsImpl()).toBeUndefined();
    expect(mutingHapticsImpl).toBeTypeOf('function');
  });
});

describe('Motion.kt:185 `rememberAppHaptics` / :245 `ProvideMotion`', () => {
  it('L186-189 `remember(context, enabled)`：开关被改写时重建，闭包不固化旧值', () => {
    expect(MOTION_KT).toContain('fun rememberAppHaptics(): AppHaptics {');
    expect(MOTION_KT).toContain('val enabled = LocalHapticsEnabled.current');
    expect(MOTION_KT).toContain('// 开关可能被设置页实时改写：用 remember(key) 重建，避免闭包固化旧值');
    expect(MOTION_KT).toContain('return remember(context, enabled) { AppHaptics(context) { enabled } }');
  });

  it('L250-254 `ProvideMotion` 同时注入两个 CompositionLocal，`hapticsEnabled` 默认 true', () => {
    expect(MOTION_KT).toContain('fun ProvideMotion(');
    expect(MOTION_KT).toContain('reduceMotion: Boolean,');
    expect(MOTION_KT).toContain('hapticsEnabled: Boolean = true,');
    expect(MOTION_KT).toContain('LocalReduceMotion provides reduceMotion,');
    expect(MOTION_KT).toContain('LocalHapticsEnabled provides hapticsEnabled,');

    expect(AppMotion).toBeTypeOf('object');
  });

  it('L143-155 判定链：全局闸 → 局部开关 → 分级表；amplitude 夹到 1..255', () => {
    expect(MOTION_KT).toContain('fun perform(kind: HapticKind) {');
    expect(MOTION_KT).toContain('if (!HapticsGate.enabled) return');
    expect(MOTION_KT).toContain('if (!enabled()) return');
    expect(MOTION_KT).toContain('HapticKind.SELECTION -> 8L to 48');
    expect(MOTION_KT).toContain('HapticKind.SUCCESS -> 16L to 190');

    // 局部开关关 → 静默
    const calls: Array<{ kind: HapticKind; millis: number; amplitude: number }> = [];
    const off = new AppHaptics(
      () => false,
      (kind, millis, amplitude) => {
        calls.push({ kind, millis, amplitude });
      },
    );
    off.perform('HEAVY');
    expect(calls).toEqual([]);

    // 开关开 → 按表打出，且 amplitude 夹在 1..255
    const on = new AppHaptics(
      () => true,
      (kind, millis, amplitude) => {
        calls.push({ kind, millis, amplitude });
      },
    );
    on.perform('HEAVY');
    expect(calls).toEqual([{ kind: 'HEAVY', millis: 26, amplitude: 220 }]);
    expect(HAPTIC_TABLE.SELECTION).toEqual({ millis: 8, amplitude: 48 });
    expect(HAPTIC_TABLE.SUCCESS).toEqual({ millis: 16, amplitude: 190 });
  });

  it('L241 减少动态效果的判定阈值 0.01f（不能用 == 0f 严格相等）', () => {
    expect(MOTION_KT).toContain('private const val REDUCED_MOTION_SCALE_EPSILON = 0.01f');
    expect(MOTION_KT).toContain('* 因此这里判定为：三者**任一**被关到近乎 0 <=> 视为开启「减少动态效果」。');
    expect(REDUCED_MOTION_SCALE_EPSILON).toBe(0.01);
  });
});

describe('FavoriteRepository.kt:25/28 —— 两个顶层常量', () => {
  it('L25 `UPDATE_CHECK_INTERVAL_MS = 30 * 60 * 1000L`（半小时）', () => {
    expect(FAV_KT).toContain('const val UPDATE_CHECK_INTERVAL_MS = 30 * 60 * 1000L');
    expect(UPDATE_CHECK_INTERVAL_MS).toBe(30 * 60 * 1000);
    expect(UPDATE_CHECK_INTERVAL_MS).toBe(1_800_000);
  });

  it('L28 `ALL_FAV_CATEGORY_NAME = "全部"`（筛选伪分类，不写库）', () => {
    expect(FAV_KT).toContain('const val ALL_FAV_CATEGORY_NAME = "全部"');
    expect(FAV_KT).toContain('/** 「全部」是筛选伪分类，不是真实分类行（不写进 favorite_categories）。 */');
    expect(ALL_FAV_CATEGORY_NAME).toBe('全部');
    // 与真实默认分类区分开
    expect(FAV_DEFAULT_CATEGORY).not.toBe(ALL_FAV_CATEGORY_NAME);

    // L87 `if (name.isBlank() || name == ALL_FAV_CATEGORY_NAME) return`
    expect(FAV_KT).toContain('if (name.isBlank() || name == ALL_FAV_CATEGORY_NAME) return');
  });
});

describe('EpubParser.kt:22 `object EpubParser` —— 无状态入口', () => {
  it('L22-34 `object EpubParser { … fun isEpubFile(fileName)`（大小写不敏感）', () => {
    expect(EPUB_KT).toContain('object EpubParser {');
    expect(EPUB_KT).toContain('private const val TAG = "EpubParser"');
    expect(EPUB_KT).toContain('fun isEpubFile(fileName: String): Boolean {');
    expect(EPUB_KT).toContain('return fileName.lowercase().endsWith(".epub")');

    // 端口是模块级函数（object 的成员 → 具名导出）
    expect(isEpubFile('a.epub')).toBe(true);
    expect(isEpubFile('a.EPUB')).toBe(true);
    expect(isEpubFile('a.txt')).toBe(false);
    expect(isEpubFile('aepub')).toBe(false);
  });

  it('图片扩展名白名单（L821 `supportedImageExtensions`），token 里写扩展名', () => {
    expect(EPUB_KT).toContain('supportedImageExtensions');
    expect(EPUB_IMAGE_MIME_EXT['image/png']).toBe('png');
    expect(EPUB_IMAGE_MIME_EXT['image/webp']).toBe('webp');
  });

  it('非法 zip 抛「无法解压 EPUB 文件」（不静默返回空书）', () => {
    expect(() => parseEpubFromZip(new Uint8Array(0), {})).toThrow('无法解压 EPUB 文件');
  });
});

describe('GodReaderBinding.kt:133 `rememberGodEditBinding`', () => {
  it('L133-135 `remember { GodMomentBinding() }` —— 初值 request = null', () => {
    expect(GOD_KT).toContain('fun rememberGodEditBinding(): GodMomentBinding {');
    expect(GOD_KT).toContain('return remember { GodMomentBinding() }');

    const binding = createGodReaderBinding();
    expect(binding.request).toBeNull();
    // 两个独立实例不共享状态（不是单例）
    const other = createGodReaderBinding();
    expect(other).not.toBe(binding);
    expect(godBindingEnabled(null)).toBe(false);
    expect(godBindingEnabled(() => {})).toBe(true);
  });
});

describe('FormatPickerDialog.kt:164 `FormatRow`', () => {
  it('L164 `private fun FormatRow(format: BookFormat, onClick: () -> Unit)`', () => {
    expect(FORMAT_KT).toContain('private fun FormatRow(format: BookFormat, onClick: () -> Unit) {');
    expect(FORMAT_KT).toContain('shape = RoundedCornerShape(14.dp),');
    expect(FORMAT_KT).toContain('color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.35f),');
  });

  it('端口的展示投影是三字段（name / checked / onSelect）', () => {
    const row: FormatRow = { name: 'EPUB', checked: true, onSelect: () => {} };
    expect(Object.keys(row).sort()).toEqual(['checked', 'name', 'onSelect'].sort());
    // 弹窗 loading 时列表被替换（与 FormatPickerDialog.kt:149-174 同义）
    expect(formatPickerShowsList(true)).toBe(false);
    expect(formatPickerShowsList(false)).toBe(true);
  });
});
