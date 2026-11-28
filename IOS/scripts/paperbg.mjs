/**
 * 把「页面底」token 从 `--wenku-panel` 改成 `--wenku-paper`。
 *
 * Android 侧两处权威：
 *   · `StarryNightBackground.kt:34` `val bgColor = MaterialTheme.colorScheme.background`
 *     —— HomeScreen.kt:666 用这个包住整页 ⇒ 页面底 = background = PaperLight(#F4F3EF)
 *   · `LibraryScreen.kt:899` `containerColor = MaterialTheme.colorScheme.surface`
 *     只用于 **Scaffold 的卡片/栏**；页面底同样是 `background`
 *
 * 上一版把 `--home-bg` / `--lib-bg` 都映射到 panel(#FDFCFA)，页面底比 Android 亮一档，
 * 灰度差 8~15 —— 正是「iOS 一片白、安卓是暖纸」的残余。
 *
 * 用法：node scripts/paperbg.mjs [--write]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WRITE = process.argv.includes('--write');

const FIXES = [
  {
    file: 'src/styles/home.css',
    from: '--home-bg: color-mix(in srgb, var(--wenku-panel) 100%, transparent);   /* Kotlin: WenkuGlass.kt:157 panel@1 */',
    to: '--home-bg: var(--wenku-paper);   /* Kotlin: StarryNightBackground.kt:34 bgColor = colorScheme.background ⇒ WenkuTokens.kt:32 PaperLight(#F4F3EF) / :38 PaperDark(#191919)，Theme.kt:82 */',
  },
  {
    file: 'src/styles/library.css',
    from: '--lib-bg: color-mix(in srgb, var(--wenku-panel) 100%, transparent);   /* Kotlin: WenkuGlass.kt:157 panel@1 */',
    to: '--lib-bg: var(--wenku-paper);   /* Kotlin: 页面底 = colorScheme.background（Theme.kt:82 PaperLight / :102 PaperDark）；LibraryScreen.kt:899 的 surface 只用于 Scaffold 栏 */',
  },
  {
    file: 'src/styles/library.css',
    from: '--lib-surface: color-mix(in srgb, var(--wenku-panel) 100%, transparent);   /* Kotlin: WenkuGlass.kt:157 panel@1 */',
    to: '--lib-surface: var(--wenku-panel);   /* Kotlin: LibraryScreen.kt:899 containerColor = colorScheme.surface ⇒ WenkuTokens.kt:33 PanelLight(#FDFCFA) / :39 PanelDark(#242424)，Theme.kt:83 */',
  },
];

for (const fix of FIXES) {
  const full = path.join(root, fix.file);
  const text = fs.readFileSync(full, 'utf8');
  if (!text.includes(fix.from)) {
    console.log(`MISS ${fix.file}: ${fix.from.slice(0, 60)}`);
    continue;
  }
  if (WRITE) fs.writeFileSync(full, text.replace(fix.from, fix.to), 'utf8');
  console.log(`OK   ${fix.file}`);
}
if (!WRITE) console.log('\n（未加 --write，未落盘）');
