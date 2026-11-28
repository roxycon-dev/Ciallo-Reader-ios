/**
 * `inkmod.mjs` —— 把旧一代「白底黑字」主题的墨色硬编码换成 Wenku 六色。
 *
 * 为什么必须做：`src/styles/**` 里除了 576 处白，还有 273 处 `#18191c`/`#1a1a1e`、
 * 137 处 `#61666d`、43 处 `#e3e5e7`、182 处 `rgba(24,25,28,α)`。
 * 它们和 `#ffffff` 是**同一套**旧主题（`Color.kt` 的 LightBg / DarkCharcoal /
 * MediumGray / DividerGray）—— 只换白不换墨，页面会变成「暖纸底 + 冷灰墨」，
 * 冷暖对不上，比全白更难看出是移植过的。
 *
 * 映射（逐项对 Kotlin 出处）：
 *
 *   #18191c / #1a1a1e / rgba(24,25,28,α)  → var(--wenku-ink) / ink@α
 *       WenkuTokens.kt:35 InkLight(#161613) / :44 InkDark(#F2F2F2)
 *       Theme.kt:86-87 onBackground/onSurface
 *   #61666d / #6b7280                     → var(--wenku-ink-secondary)
 *       WenkuTokens.kt:36 InkSecondaryLight(#646B62) / :45 InkSecondaryDark(#B7B7B7)
 *       Theme.kt:88 onSurfaceVariant
 *   #e3e5e7 / #dad5c9 / #e0e0e0            → var(--wenku-outline)
 *       WenkuTokens.kt:260 亮色 Color(0xFFD9D5CA) / :43 OutlineDark(#3C3C3C)
 *       （Theme.kt:90 outlineVariant #DAD5C9 / L95 surfaceContainerHighest #E5E1D7）
 *
 * **不动**的地方：
 *   · 主色 `#059669` / `#10b981` / `#2563eb` 及其 alpha 档（`Colors.kt` 的 BasePrimaryColors）
 *   · 阅读器自带的 5 套主题（`--rd-*` / sepia / eye-green / night / oled 的固定底色）
 *   · 深色块里的 `#0f141c`（SplashScreen）/ `#2b2d31`（HomeScreen 深色搜索框）
 *
 * 每处改写都追加 `/* Kotlin: … *\/` 行内注释。
 *
 * 用法：node scripts/inkmod.mjs [--write]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const stylesDir = path.join(root, 'src', 'styles');
const WRITE = process.argv.includes('--write');

/** 墨色替换表：`正则 → (alphaText|null) → [CSS 值, Kotlin 出处]`。顺序重要（长的先匹配）。 */
const INK_RULES = [
  // rgba(24, 25, 28, α) —— Color.kt 的 DarkCharcoal@α，即旧 onSurface@α
  {
    re: /rgba\(\s*24\s*,\s*25\s*,\s*28\s*,\s*([0-9.]+)\s*\)/gi,
    build: (alpha) => [
      `color-mix(in srgb, var(--wenku-ink) ${pct(alpha)}%, transparent)`,
      'WenkuGlass.kt:143 ink@α（旧 rgba(24,25,28,α)）',
    ],
  },
  // #18191c / #1a1a1e（大小写两种）
  {
    re: /#(?:18191c|1a1a1e)\b/gi,
    build: () => ['var(--wenku-ink)', 'WenkuTokens.kt:35 InkLight / :44 InkDark'],
  },
  // #61666d / #6b7280 —— MediumGray
  {
    re: /#(?:61666d|6b7280)\b/gi,
    build: () => [
      'var(--wenku-ink-secondary)',
      'WenkuTokens.kt:36 InkSecondaryLight / :45 InkSecondaryDark',
    ],
  },
  // #e3e5e7 / #dad5c9 / #e0e0e0 —— DividerGray / outlineVariant
  {
    re: /#(?:e3e5e7|dad5c9|e0e0e0)\b/gi,
    build: () => ['var(--wenku-outline)', 'WenkuTokens.kt:260 outline（亮 #D9D5CA / 暗 #3C3C3C）'],
  },
  // rgba(97,102,109,α) / rgba(154,160,166,α) —— MediumGray@α（两代灰）
  {
    re: /rgba\(\s*(?:97|154)\s*,\s*(?:102|160)\s*,\s*(?:109|166)\s*,\s*([0-9.]+)\s*\)/gi,
    build: (alpha) => [
      `color-mix(in srgb, var(--wenku-ink-secondary) ${pct(alpha)}%, transparent)`,
      'WenkuGlass.kt:143 inkSecondary@α',
    ],
  },
  // rgba(227, 229, 231, α) —— DividerGray@α
  {
    re: /rgba\(\s*227\s*,\s*229\s*,\s*231\s*,\s*([0-9.]+)\s*\)/gi,
    build: (alpha) => [
      `color-mix(in srgb, var(--wenku-outline) ${pct(alpha)}%, transparent)`,
      'WenkuTokens.kt:260 outline@α',
    ],
  },
];

function pct(alpha) {
  return String(Math.round(Number(alpha) * 1000) / 10);
}

/**
 * 这些行/块要整体跳过：
 *  · 阅读器的 5 套自有主题（`--rd-*` / sepia / eye / night / oled）—— 用户在阅读器里
 *    单独选，与 App 主题无关（与 Android 一致，Kotlin `ReaderScreen.kt` 也自带底色）。
 *  · 注释行。
 */
const SKIP_SELECTOR = /rd-|reader-theme|sepia|eye-green|night-mode|oled|splash|comic-core|comic-chrome/i;

function codeOnly(line) {
  const t = line.trim();
  return !(t.startsWith('/*') || t.startsWith('*') || t.startsWith('//'));
}

const stats = {};
const perFile = {};
const samples = [];

for (const file of fs.readdirSync(stylesDir).filter((f) => f.endsWith('.css'))) {
  const full = path.join(stylesDir, file);
  const before = fs.readFileSync(full, 'utf8');
  const lines = before.split('\n');
  let selector = '';
  let inComment = false;
  let touched = 0;

  const out = lines.map((line) => {
    const t = line.trim();
    if (t.startsWith('/*')) inComment = !t.includes('*/');
    else if (inComment && t.includes('*/')) inComment = false;
    if (inComment || !codeOnly(line)) return line;
    if (t.includes('{')) selector = t.replace(/\{$/, '').trim();
    if (SKIP_SELECTOR.test(selector)) return line;
    // 变量定义行（`--rd-*: …` 之类）与 @media / @keyframes 属性不动
    if (/^\s*--(?:rd|color)-/.test(line) && !/^\s*--(?:color-light-bg|color-surface|color-on-light|color-medium-gray|color-divider-gray|color-pure-white)\b/.test(line)) {
      return line;
    }

    let next = line;
    let note = null;
    for (const rule of INK_RULES) {
      next = next.replace(rule.re, (match, alpha) => {
        const [value, kotlin] = rule.build(alpha);
        note = kotlin;
        return value;
      });
    }
    if (next === line) return line;
    touched += 1;
    if (samples.length < 20) samples.push({ file, before: line.trim().slice(0, 110), after: next.trim().slice(0, 110) });
    const indent = /^\s*/.exec(line)[0];
    const hasComment = /Kotlin:/.test(line);
    return hasComment ? `${next}` : `${next} ${indent}/* Kotlin: ${note ?? 'Wenku token'} */`;
  });

  if (touched > 0) {
    perFile[file] = touched;
    stats[file] = touched;
    if (WRITE) fs.writeFileSync(full, out.join('\n'), 'utf8');
  }
}

const total = Object.values(perFile).reduce((a, b) => a + b, 0);
console.log(`共改写 ${String(total)} 行，涉及 ${String(Object.keys(perFile).length)} 个文件`);
for (const [f, n] of Object.entries(perFile).sort((a, b) => b[1] - a[1])) {
  console.log(`  ${f.padEnd(28)} ${String(n)}`);
}
console.log(`\n样例（前 ${String(samples.length)} 条）：`);
for (const s of samples) {
  console.log(`  ${s.file}`);
  console.log(`    - ${s.before}`);
  console.log(`    + ${s.after}`);
}
if (!WRITE) console.log('\n（未加 --write，未落盘）');
