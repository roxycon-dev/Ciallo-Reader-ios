/**
 * `darkwhitemod.mjs` —— 深色主题里「白@低 alpha」的收尾（最后 11 处）。
 *
 * 这些白全部是 `Color.White.copy(alpha = 0.06f … 0.24f)` 一类**深色底上的提亮层**：
 * 描边发丝线、分隔线、涟漪高光。Android 深色档的对应语义是
 * 「在 `#191919`/`#242424` 上抬一点」，而 Wenku 深色墨色 `InkDark = #F2F2F2`
 * 就是这套主题的「白」—— 用 `--wenku-ink` 的 alpha 档，
 * 两套主题同时正确（亮色档 ink = #161613 ⇒ 压暗而非提亮，但这类规则都挂在
 * `[data-theme='dark']` 下，亮色分支另有对应声明）。
 *
 * 用法：node scripts/darkwhitemod.mjs [--write]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const stylesDir = path.join(root, 'src', 'styles');
const WRITE = process.argv.includes('--write');

const WHITE_RE = /#fff\b|#ffffff\b|rgba\(\s*255\s*,\s*255\s*,\s*255\s*,\s*[0-9.]+\s*\)|(?<![-a-z.])white\b/i;

function pct(alpha) {
  return String(Math.round(Number(alpha) * 1000) / 10);
}

let total = 0;
const samples = [];

for (const file of fs.readdirSync(stylesDir).filter((f) => f.endsWith('.css'))) {
  const full = path.join(stylesDir, file);
  const before = fs.readFileSync(full, 'utf8');
  const lines = before.split('\n');
  let inComment = false;
  let selector = '';
  let touched = 0;

  const out = lines.map((line) => {
    const t = line.trim();
    if (t.startsWith('/*')) inComment = !t.includes('*/');
    else if (inComment && t.includes('*/')) inComment = false;
    if (inComment) return line;
    if (t.includes('{')) selector = t.replace(/\{$/, '').trim();
    if (!WHITE_RE.test(line) || /white-space/i.test(line) || /Kotlin:/.test(line)) return line;
    if (!t.includes(':')) return line;
    if (t.startsWith('*')) return line;

    const ci = t.indexOf(':');
    const prop = t.slice(0, ci).trim();
    const value = t.slice(ci + 1).replace(/;.*$/, '').trim();

    /**
     * 只处理**深色档的光学层**：
     *   · 规则挂在 `[data-theme='dark']` 下（深色专用覆盖）
     *   · 且是「低 alpha 白」（α < 0.30）—— 描边发丝线 / 分隔线 / 涟漪高光
     *   · 且属性是 background / box-shadow / border*
     * 主色按钮上的不透明白字、压图白字一律不碰（它们走白名单）。
     */
    const isDarkRule = selector.includes("[data-theme='dark']");
    const isOpticsProp = /^(background|background-color|box-shadow|border|border-top|border-bottom|border-left|border-right|border-color|border-top-color)$/.test(prop);
    const alphaMatch = /rgba\(\s*255\s*,\s*255\s*,\s*255\s*,\s*([0-9.]+)\s*\)/i.exec(value);
    const alpha = alphaMatch === null ? 1 : Number(alphaMatch[1]);
    const isSolidHex = /^#fff(f{3})?$/i.test(value) || /^white$/i.test(value);
    if (!isDarkRule || !isOpticsProp) return line;
    if (!isSolidHex && alpha >= 0.3) return line;

    let next = line.replace(
      /rgba\(\s*255\s*,\s*255\s*,\s*255\s*,\s*([0-9.]+)\s*\)/gi,
      (match, a) => `color-mix(in srgb, var(--wenku-ink) ${pct(a)}%, transparent)`,
    );
    next = next.replace(/#fff(?:fff)?\b/gi, 'var(--wenku-ink)');
    next = next.replace(/(?<![-a-z.])white\b/gi, 'var(--wenku-ink)');
    if (next === line) return line;
    touched += 1;
    if (samples.length < 15) samples.push({ file, before: t.slice(0, 110), after: next.trim().slice(0, 110) });
    const indent = /^\s*/.exec(line)[0];
    const trimmed = next.replace(/\s+$/, '');
    return /;$/.test(trimmed)
      ? `${trimmed.slice(0, -1)}; ${indent}/* Kotlin: WenkuTokens.kt:44 InkDark(#F2F2F2) 的 alpha 档（深色提亮层） */`
      : `${trimmed} ${indent}/* Kotlin: WenkuTokens.kt:44 InkDark(#F2F2F2) 的 alpha 档 */`;
  });

  if (touched > 0) {
    total += touched;
    if (WRITE) fs.writeFileSync(full, out.join('\n'), 'utf8');
    console.log(`${file}: ${String(touched)} 处`);
  }
}

console.log(`\n共 ${String(total)} 处`);
for (const s of samples) {
  console.log(`  ${s.file}`);
  console.log(`    - ${s.before}`);
  console.log(`    + ${s.after}`);
}
if (!WRITE) console.log('\n（未加 --write，未落盘）');
