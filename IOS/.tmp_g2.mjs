import { readFileSync, writeFileSync } from 'node:fs';
const f = 'src/styles/discover.css';
let s = readFileSync(f, 'utf8');
const eol = s.includes('\r\n') ? '\r\n' : '\n';
const before = "  color: var(--color-on-light, var(--wenku-ink)); background: var(--color-surface, #fff);   /* Kotlin: WenkuTokens.kt:35 InkLight / :44 InkDark */";
if (!s.includes(before)) throw new Error('discover bg anchor missing');
const after = [
  '  color: var(--color-on-light, var(--wenku-ink));',
  '  /*',
  '   * Kotlin `MainActivity.kt:829-837`：',
  '   * ```kotlin',
  '   * Scaffold(',
  '   *     contentWindowInsets = WindowInsets(0, 0, 0, 0),',
  '   *     containerColor = if (LocalAppBackgroundActive.current) Color.Transparent',
  '   *                      else MaterialTheme.colorScheme.background,',
  '   * ```',
  '   * `colorScheme.background` = `Theme.kt:82` `WenkuTokens.PaperLight` = **#F4F3EF**（paper）。',
  '   *',
  '   * 上一版写成 `var(--color-surface, #fff)` —— 那是 `surface` = `PanelLight` #FDFCFA，',
  '   * 比 paper 亮 9 个灰阶。实测代价：`05-discover` 整屏偏白（Android `#f4f3ef` vs',
  '   * iOS `#f3f7f4`），叠上 `--wenku-halo` 的 5% 主色光晕之后整页发绿，',
  '   * Tab 栏（半透明 `panel@.70` 采背景）跟着偏绿 Δ16。',
  '   *',
  '   * `LocalAppBackgroundActive`（用户自选壁纸）为真时是 `Color.Transparent` ——',
  '   * Web 侧由 `.app-wallpaper` 那层承担，页面容器保持透明即可（`.app-shell` 有壁纸时',
  '   * `data-wallpaper` 属性在，见 `App.tsx`）。',
  '   */',
  '  background: var(--wenku-paper, var(--color-surface, #f4f3ef));',
].join(eol);
writeFileSync(f, s.replace(before, after), 'utf8');
console.log('discover bg fixed');
