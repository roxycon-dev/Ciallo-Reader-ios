/**
 * 修正 `newSettingsScreens.test.tsx` 里主题调色板的期望值。
 *
 * `ThemePaletteScreen.kt:111-113`（1.6.6）：
 *   ```
 *   lerp(colors.surface, colors.primary, .22f)
 *   lerp(colors.surface, colors.secondary, .16f)
 *   colors.surfaceContainerHighest
 *   ```
 *
 * 测试此前把 `colors.surface` 写成 `'#FFFFFF'`、把 `surfaceContainerHighest` 写成
 * `'#E6E0E9'` —— 那是 1.6.5 的 M3 默认值。1.6.6 的 `surface` 是
 * `WenkuTokens.kt:33 PanelLight = #FDFCFA`（`Theme.kt:83`），
 * `surfaceContainerHighest` 是 `Theme.kt:95 = #E5E1D7`。
 *
 * 页面实现（`src/ui/pages/ThemePalettePage.tsx:158-159`）早已按 `colorScheme.surface` 计算，
 * 所以只需把**测试的期望**改成 Kotlin 真值。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const file = path.join(root, 'tests', 'unit', 'newSettingsScreens.test.tsx');
const WRITE = process.argv.includes('--write');

const text = fs.readFileSync(file, 'utf8');

const pairs = [
  {
    from: [
      '    const expected = [',
      "      '#059669',",
      "      '#10B981',",
      "      mixHex('#FFFFFF', '#059669', 0.22),",
      "      mixHex('#FFFFFF', '#10B981', 0.16),",
      "      '#E6E0E9',",
      '    ];',
    ].join('\n'),
    to: [
      '    /**',
      '     * `ThemePaletteScreen.kt:111-113`（1.6.6）：',
      '     *   lerp(colors.surface, colors.primary, .22f)',
      '     *   lerp(colors.surface, colors.secondary, .16f)',
      '     *   colors.surfaceContainerHighest',
      '     * `colors.surface` = WenkuTokens.kt:33 PanelLight #FDFCFA（Theme.kt:83），',
      '     * `surfaceContainerHighest` = Theme.kt:95 #E5E1D7 —— 都不是 1.6.5 的 M3 默认值。',
      '     */',
      '    const expected = [',
      "      '#059669',",
      "      '#10B981',",
      "      mixHex('#FDFCFA', '#059669', 0.22),",
      "      mixHex('#FDFCFA', '#10B981', 0.16),",
      "      '#E5E1D7',",
      '    ];',
    ].join('\n'),
  },
];

let next = text;
for (const pair of pairs) {
  if (!next.includes(pair.from)) {
    console.error(`MISS: ${pair.from.slice(0, 60).replace(/\n/g, ' | ')}`);
    process.exit(1);
  }
  next = next.replace(pair.from, pair.to);
}

if (WRITE) {
  fs.writeFileSync(file, next, 'utf8');
  console.log('OK   已按 Kotlin 1.6.6 修正调色板期望值');
} else {
  console.log('（未加 --write，未落盘）');
}
