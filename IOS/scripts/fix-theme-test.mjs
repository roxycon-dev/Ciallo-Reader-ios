/** 把 uiThemeTheme.test.ts 的浅/深色断言改成 1.6.6 的 Wenku token 值。 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const file = path.join(root, 'tests', 'unit', 'uiThemeTheme.test.ts');
let text = fs.readFileSync(file, 'utf8');

const replacements = [
  {
    from: "it('light: white background, pure-white surface, charcoal on-surface', () => {",
    to: "it('light: PaperLight background, PanelLight surface, InkLight on-surface (1.6.6)', () => {",
  },
  {
    from: [
      "      background: '#FFFFFF', // LightBg (L62)",
      "      surface: '#FFFFFF', // PureWhite (L63)",
      "      onBackground: '#18191C', // DarkCharcoal (L64)",
      "      onSurface: '#18191C', // DarkCharcoal (L65)",
    ].join('\n'),
    to: [
      '      // 1.6.6 Theme.kt:82-87 已把 lightColorScheme 换成 Wenku 论文字纸色：',
      '      // L82 background = WenkuTokens.PaperLight = #F4F3EF（不是 Color.kt 的 LightBg #FFFFFF）',
      '      // L83 surface    = WenkuTokens.PanelLight = #FDFCFA（不是 PureWhite）',
      '      // L86-87 onBackground/onSurface = InkLight = #161613（不是 DarkCharcoal #18191C）',
      "      background: '#f4f3ef',",
      "      surface: '#fdfcfa',",
      "      onBackground: '#161613',",
      "      onSurface: '#161613',",
    ].join('\n'),
  },
  {
    from: "it('dark: charcoal background, #222428 surface, #D4D4D4 on-surface', () => {",
    to: "it('dark: PaperDark background, PanelDark surface, InkDark on-surface (1.6.6)', () => {",
  },
  {
    from: [
      "      background: '#18191C', // DarkCharcoal (L72)",
      "      surface: '#222428', // Color(0xFF222428) (L73)",
      "      onBackground: '#D4D4D4', // NightText (L74)",
      "      onSurface: '#D4D4D4', // NightText (L75)",
    ].join('\n'),
    to: [
      '      // 1.6.6 Theme.kt:102-107：',
      '      // L102 background = PaperDark = #191919（不是 DarkCharcoal #18191C）',
      '      // L103 surface    = PanelDark = #242424（不是 #222428）',
      '      // L106-107 onBackground/onSurface = InkDark = #F2F2F2（不是 NightText #D4D4D4）',
      "      background: '#191919',",
      "      surface: '#242424',",
      "      onBackground: '#f2f2f2',",
      "      onSurface: '#f2f2f2',",
    ].join('\n'),
  },
  {
    from: "  it('theme.css now carries the dark surface #222428', async () => {",
    to: "  it('theme.css carries the Wenku six colours for both schemes', async () => {",
  },
  {
    from: [
      '    expect(DARK_SURFACE).toBe(\'#222428\');',
      "    const { readFileSync } = await import('node:fs');",
      "    const { join } = await import('node:path');",
      "    const css = readFileSync(join(process.cwd(), 'src/styles/theme.css'), 'utf8');",
      '    // 浅色仍是默认值',
      "    expect(css).toContain('--color-surface: #ffffff;');",
    ].join('\n'),
    to: [
      '    // 浅色底 = Theme.kt:82 PaperLight；surface = :83 PanelLight（都不是纯白）',
      "    const { readFileSync } = await import('node:fs');",
      "    const { join } = await import('node:path');",
      "    const css = readFileSync(join(process.cwd(), 'src/styles/theme.css'), 'utf8');",
      "    expect(css).toContain('--wenku-paper: #f4f3ef;');",
      "    expect(css).toContain('--wenku-panel: #fdfcfa;');",
      "    expect(css).toContain('--color-surface: var(--wenku-panel);');",
    ].join('\n'),
  },
  {
    from: [
      "    expect(darkBlock).toContain('--color-surface: #222428;');",
      "    expect(darkBlock).toContain('--color-light-bg: #18191c;');",
      '    // Theme.kt L74-75 onBackground = onSurface = NightText #D4D4D4',
      "    expect(darkBlock).toContain('--color-on-light: #d4d4d4;');",
    ].join('\n'),
    to: [
      '    // 暗色档 = Theme.kt:102-107 的 Wenku token',
      "    expect(darkBlock).toContain('--wenku-paper: #191919;');",
      "    expect(darkBlock).toContain('--wenku-panel: #242424;');",
      "    expect(darkBlock).toContain('--wenku-ink: #f2f2f2;');",
      "    expect(darkBlock).toContain('--color-surface: var(--wenku-panel);');",
      "    expect(darkBlock).toContain('--color-light-bg: var(--wenku-paper);');",
    ].join('\n'),
  },
  {
    from: [
      "  it('resolveColorScheme picks by darkTheme (Kotlin L78)', () => {",
      "    expect(resolveColorScheme({ darkTheme: false }).colorScheme.surface).toBe('#FFFFFF');",
    ].join('\n'),
    to: [
      "  it('resolveColorScheme picks by darkTheme (Kotlin L118)', () => {",
      "    expect(resolveColorScheme({ darkTheme: false }).colorScheme.surface).toBe('#fdfcfa');",
    ].join('\n'),
  },
];

for (const r of replacements) {
  if (!text.includes(r.from)) {
    console.error(`MISS: ${r.from.slice(0, 70).replace(/\n/g, ' | ')}`);
    process.exitCode = 1;
    continue;
  }
  text = text.replace(r.from, r.to);
}

fs.writeFileSync(file, text, 'utf8');
console.log('OK   uiThemeTheme.test.ts patched');
