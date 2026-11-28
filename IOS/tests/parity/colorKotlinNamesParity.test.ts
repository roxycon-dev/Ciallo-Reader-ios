/**
 * colorKotlinNamesParity.test.ts —— `Color.kt` 的 16 个 `val` 在 iOS 侧的**Kotlin 原名**。
 *
 * 背景：`src/core/ui-theme/color.ts` 早已逐行移植了 `Color.kt`（色板 + WCAG 亮度 +
 * `onColor` + `glassTitleColor`），但常量按 Web 习惯写成 `MINT_GOLD` / `SEPIA_BG` …，
 * 于是 `parityLedger` 把 `MintGold` / `SepiaBg` / … 这 16 条记成 `gap`。
 * 现在 `color.ts` 尾部补了同名导出（同一份值的第二个名字，不是抄一遍十六进制），本文件钉住：
 *
 *   ① 每个 Kotlin 名都在 `Color.kt` 自己那一行上（`androidReference()` 读快照，不写死路径）；
 *   ② 导出的值与 Kotlin 的 `0xAARRGGBB` 逐位一致（比较 RGB，忽略 alpha）；
 *   ③ 别名与规范常量**同一引用语义**（`MintGold === MINT_GOLD`），且 `READER_PRESETS`
 *      不是第二份真值 —— 改了色板别名会跟着变，不会各自漂移；
 *   ④ 两个 `@Composable get()`（`MintPrimary` / `MintSecondary`）是「传 scheme 的函数」，
 *      与 `resolveMintPrimary` / `resolveMintSecondary` 同值，不偷偷读某个全局主题。
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import {
  DARK_CHARCOAL,
  DIVIDER_GRAY,
  EYE_GREEN_BG,
  EYE_GREEN_TEXT,
  LIGHT_BG,
  MEDIUM_GRAY,
  MINT_GOLD,
  NIGHT_BG,
  NIGHT_TEXT,
  OLED_BG,
  OLED_TEXT,
  PURE_WHITE,
  READER_PRESETS,
  SEPIA_BG,
  SEPIA_TEXT,
  DarkCharcoal,
  DividerGray,
  EyeGreenBg,
  EyeGreenText,
  LightBg,
  MediumGray,
  MintGold,
  MintPrimary,
  MintSecondary,
  NightBg,
  NightText,
  OledBg,
  OledText,
  PureWhite,
  SepiaBg,
  SepiaText,
  resolveMintPrimary,
  resolveMintSecondary,
  type MaterialColorScheme,
} from '@core/ui-theme/color';

import { androidReference } from '../helpers/androidReference';

const SOURCE = readFileSync(
  androidReference('app/src/main/java/com/example/ui/theme/Color.kt'),
  'utf8',
);
const LINES = SOURCE.split(/\r?\n/);

/** `Color.kt` 的 16 条 `val`：行号 + Kotlin 名 + iOS 侧同名导出的值。 */
interface ColorDecl {
  readonly line: number;
  readonly name: string;
  readonly ts: string;
  /** 同值的规范常量（`SCREAMING_SNAKE`），用来证明别名不是第二份真值。 */
  readonly canonical: string;
}

const DECLS: readonly ColorDecl[] = [
  { line: 17, name: 'MintGold', ts: MintGold, canonical: MINT_GOLD },
  { line: 19, name: 'DarkCharcoal', ts: DarkCharcoal, canonical: DARK_CHARCOAL },
  { line: 20, name: 'MediumGray', ts: MediumGray, canonical: MEDIUM_GRAY },
  { line: 21, name: 'DividerGray', ts: DividerGray, canonical: DIVIDER_GRAY },
  { line: 22, name: 'LightBg', ts: LightBg, canonical: LIGHT_BG },
  { line: 23, name: 'PureWhite', ts: PureWhite, canonical: PURE_WHITE },
  { line: 26, name: 'SepiaBg', ts: SepiaBg, canonical: SEPIA_BG },
  { line: 27, name: 'SepiaText', ts: SepiaText, canonical: SEPIA_TEXT },
  { line: 29, name: 'EyeGreenBg', ts: EyeGreenBg, canonical: EYE_GREEN_BG },
  { line: 30, name: 'EyeGreenText', ts: EyeGreenText, canonical: EYE_GREEN_TEXT },
  { line: 32, name: 'NightBg', ts: NightBg, canonical: NIGHT_BG },
  { line: 33, name: 'NightText', ts: NightText, canonical: NIGHT_TEXT },
  { line: 35, name: 'OledBg', ts: OledBg, canonical: OLED_BG },
  { line: 36, name: 'OledText', ts: OledText, canonical: OLED_TEXT },
];

/** `val NAME = Color(0xAARRGGBB)` → `#RRGGBB`（忽略 alpha，与 `color.ts` 的约定一致）。 */
function ktColorAt(line: number, name: string): string | null {
  const actual = LINES[line - 1] ?? '';
  const match = new RegExp(`^val ${name} = Color\\(0x([0-9A-Fa-f]{8})\\)`).exec(actual.trim());
  if (match === null) return null;
  return `#${(match[1] ?? '').slice(2).toUpperCase()}`;
}

const SCHEME: MaterialColorScheme = {
  primary: '#00AEEC',
  secondary: '#FB7299',
  tertiary: '#E8C97A',
  background: '#FFFFFF',
  surface: '#F6F7F8',
  onBackground: '#18191C',
  onSurface: '#18191C',
};

describe('① 16 条 Kotlin `val` 的行号与名字', () => {
  it('每条都落在自己声称的那一行，且那一行就是 `val <名字> = Color(0x…)`', () => {
    const drift: string[] = [];
    for (const decl of DECLS) {
      const actual = (LINES[decl.line - 1] ?? '').trim();
      if (!actual.startsWith(`val ${decl.name} = Color(0x`)) {
        drift.push(`Color.kt:${String(decl.line)} 应为 val ${decl.name}，实为 ${JSON.stringify(actual)}`);
        continue;
      }
      if (ktColorAt(decl.line, decl.name) === null) drift.push(`Color.kt:${String(decl.line)} 解析不出十六进制`);
    }
    expect(drift).toEqual([]);
  });

  it('两个 `@Composable get()` 也各占一行（L9 / L13），值来自 MaterialTheme', () => {
    expect((LINES[8] ?? '').trim()).toBe('val MintPrimary: Color');
    expect((LINES[10] ?? '').trim()).toBe('get() = MaterialTheme.colorScheme.primary');
    expect((LINES[12] ?? '').trim()).toBe('val MintSecondary: Color');
    expect((LINES[14] ?? '').trim()).toBe('get() = MaterialTheme.colorScheme.secondary');
  });
});

describe('② 别名与 Kotlin 原文逐位一致（比较 RGB）', () => {
  it('14 个色板别名 = Color.kt 的 0xAARRGGBB 去掉 alpha', () => {
    const drift: string[] = [];
    for (const decl of DECLS) {
      const ktHex = ktColorAt(decl.line, decl.name);
      if (ktHex === null) {
        drift.push(`${decl.name}：Kotlin 里没解析到`);
        continue;
      }
      if (ktHex !== decl.ts.toUpperCase()) drift.push(`${decl.name}: Kotlin=${ktHex} TS=${decl.ts}`);
    }
    expect(drift).toEqual([]);
  });

  it('别名就是规范常量本身（同一份真值，不是抄一遍）', () => {
    for (const decl of DECLS) {
      expect(decl.ts, `${decl.name} 与 ${decl.canonical} 应当同值`).toBe(decl.canonical);
    }
  });

  it('`READER_PRESETS` 里的四对颜色也指向同一批别名', () => {
    expect(READER_PRESETS.sepia).toEqual({ background: SepiaBg, text: SepiaText });
    expect(READER_PRESETS.eyeGreen).toEqual({ background: EyeGreenBg, text: EyeGreenText });
    expect(READER_PRESETS.night).toEqual({ background: NightBg, text: NightText });
    expect(READER_PRESETS.oled).toEqual({ background: OledBg, text: OledText });
  });
});

describe('③ MintPrimary / MintSecondary：`@Composable get()` → 传 scheme 的函数', () => {
  it('与 resolveMintPrimary / resolveMintSecondary 同值，不读全局主题', () => {
    expect(MintPrimary(SCHEME)).toBe(resolveMintPrimary(SCHEME));
    expect(MintSecondary(SCHEME)).toBe(resolveMintSecondary(SCHEME));
    expect(MintPrimary(SCHEME)).toBe('#00AEEC');
    expect(MintSecondary(SCHEME)).toBe('#FB7299');
  });

  it('换一份 scheme 就换一份结果（确实是入参驱动）', () => {
    const other: MaterialColorScheme = { ...SCHEME, primary: '#123456', secondary: '#654321' };
    expect(MintPrimary(other)).toBe('#123456');
    expect(MintSecondary(other)).toBe('#654321');
    expect(MintPrimary(SCHEME)).toBe('#00AEEC');
  });
});

describe('④ 16 条名字都在 iOS 侧导出了', () => {
  it('模块对象上逐个点名', async () => {
    const mod: Record<string, unknown> = await import('@core/ui-theme/color');
    const names = ['MintPrimary', 'MintSecondary', ...DECLS.map((d) => d.name)];
    expect(names.length).toBe(16);
    const missing = names.filter((name) => mod[name] === undefined);
    expect(missing).toEqual([]);
  });
});
