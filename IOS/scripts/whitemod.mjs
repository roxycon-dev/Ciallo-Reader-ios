/**
 * `whitemod.mjs` —— 把 `src/styles/**` 里的硬编码白改成 Wenku 六色（§五.2 的 0 处目标）。
 *
 * 判定不是「见到白就换纸色」——那会把压在封面/主色按钮上的白字一起改掉。
 * 每一处都按**同一条规则块内的上下文**判定：
 *
 *   B1 `background` 实心白 + 选择器像 surface → `var(--wenku-panel)`  [WenkuTokens.kt:33]
 *   B2 `background` 实心白 + 选择器像 page    → `var(--wenku-paper)`  [WenkuTokens.kt:32]
 *   B3 `background` 白@α(≥.66)                → panel 的 α 档          [WenkuGlass.kt:157]
 *   B4 `background` 白@α(<.66)                → raised 的 α 档         [WenkuTokens.kt:258]
 *   F1 `color: #fff` 且同规则块有深色/主色背景，或选择器是按钮/压图文字 → **保留**（Android 就是 Color.White）
 *   F2 `color` 其余                            → ink / ink@α           [WenkuTokens.kt:35 / WenkuGlass.kt:143]
 *   O1 `border*` 白                            → outline@α             [WenkuTokens.kt:260]
 *   O2 `box-shadow` / `text-shadow` 白          → **保留**（光学高光 = Color.White.copy）
 *   O3 渐变里的白                              → **保留**（光学层）
 *
 * 每处改写都追加 `/* Kotlin: … *\/` 行内注释（要求「每处替换必须写 Kotlin 出处」）。
 *
 * 实现要点：**先在「去注释视图」上解析 CSS 结构**（注释里的 `{`/`}` 与
 * `Modifier.graphicsLayer` 这类文本会把朴素解析器带偏），再回到原始行输出，
 * 行号与列宽完全不变。
 *
 * 用法：node scripts/whitemod.mjs [--write]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const stylesDir = path.join(root, 'src', 'styles');
const WRITE = process.argv.includes('--write');

const WHITE_RE = /#fff\b|#ffffff\b|rgba\(\s*255\s*,\s*255\s*,\s*255\s*,\s*[0-9.]+\s*\)|(?<![-a-z.])white\b/i;

const SURFACE_SEL = /card|panel|sheet|dialog|menu|popover|popup|input|field|search|list|row|toolbar|topbar|bottombar|header|footer|nav|tab|chip|pill|toast|tooltip|dropdown|select|modal|drawer|tile|item|group|block|section|container|wrapper|form|notice|banner|entry|segment|switch|slider|stepper|indicator/i;
const PAGE_SEL = /^(?:html|body)|-page|\.page\b|root|shell|screen|scroll|viewport|route|-content\b/i;
/** 选择器像「压在主色/深色/图片上的文字」。 */
const ON_ACCENT_SEL = /primary|btn|button|cta|action|fab|danger|error|badge|tag|count|check|selected|active|emphasize|accent|hero|cover|poster|vinyl|pola|rank|thumb|overlay|scrim|splash|mascot|avatar|ribbon|toast|tooltip|filled|on-accent/i;
/**
 * 同规则块内的深色/主色背景判定。**只匹配真正的深色**（`#0`–`#3` 开头的 6 位 hex、
 * `rgba(0..` 之类的暗色、主色/渐变变量），不用宽泛的 `#0` 前缀。
 */
const DARK_BG_HINT =
  /var\(--color-primary|var\(--color-danger|var\(--gradient-|var\(--home-primary|var\(--comic-[a-z-]*bg|linear-gradient\(\s*(?:1[0-9]{2}deg|to bottom)|#(?:0[0-9a-f]{5}|1[0-9a-f]{5}|2[0-9a-f]{5}|3[0-9a-f]{5})\b|rgba\(\s*(?:0|[1-5]?\d)\s*,\s*(?:0|[1-5]?\d)\s*,\s*(?:0|[1-5]?\d)\s*,/i;

function alphaOf(value) {
  const rgba = /rgba\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*,\s*([0-9.]+)\s*\)/i.exec(value);
  if (rgba !== null) return Number(rgba[1]);
  return 1;
}

function mixOf(varName, alpha) {
  const pct = Math.round(alpha * 1000) / 10;
  return `color-mix(in srgb, var(${varName}) ${String(pct)}%, transparent)`;
}

/** 去注释视图：每个字符保留原位置，注释内容替换成空格（换行保留）。 */
function stripComments(text) {
  let out = '';
  let i = 0;
  while (i < text.length) {
    if (text.startsWith('/*', i)) {
      const end = text.indexOf('*/', i + 2);
      const stop = end < 0 ? text.length : end + 2;
      for (let k = i; k < stop; k += 1) out += text[k] === '\n' ? '\n' : ' ';
      i = stop;
      continue;
    }
    out += text[i];
    i += 1;
  }
  return out;
}

const stats = {};
const kept = [];

function bump(k) {
  stats[k] = (stats[k] ?? 0) + 1;
}

/**
 * 处理一个规则块的正文行（原始行；同一批行在去注释视图里的对应行用于结构判断）。
 */
function processRule(selector, bodyCode, bodyOrig) {
  const joined = bodyCode.join('\n');
  const hasDarkBg = DARK_BG_HINT.test(joined);
  const onAccent = ON_ACCENT_SEL.test(selector);
  const isSurface = SURFACE_SEL.test(selector);
  const isPage = PAGE_SEL.test(selector);
  const out = [];
  let touched = 0;

  for (let index = 0; index < bodyOrig.length; index += 1) {
    const rawLine = bodyOrig[index];
    const codeLine = bodyCode[index];
    const trimmed = codeLine.trim();
    if (!WHITE_RE.test(codeLine) || /white-space/i.test(codeLine) || !trimmed.includes(':')) {
      out.push(rawLine);
      continue;
    }
    const ci = trimmed.indexOf(':');
    const prop = trimmed.slice(0, ci).trim();
    const rest = trimmed.slice(ci + 1);
    const semi = rest.lastIndexOf(';');
    const value = semi >= 0 ? rest.slice(0, semi).trim() : rest.trim();
    const tail = semi >= 0 ? ';' : '';
    if (!WHITE_RE.test(value)) {
      out.push(rawLine);
      continue;
    }
    const indent = /^\s*/.exec(rawLine)[0];

    if (prop === 'box-shadow' || prop === 'text-shadow') {
      kept.push({ selector, prop, value, why: 'optics: shadow 高光 = Color.White.copy' });
      out.push(rawLine);
      continue;
    }
    if (/gradient\(/i.test(value)) {
      kept.push({ selector, prop, value, why: 'optics: gradient 内白高光' });
      out.push(rawLine);
      continue;
    }

    if (prop.startsWith('border')) {
      const alpha = alphaOf(value);
      const replaced = value.replace(
        /(#fff\b|#ffffff\b|rgba\(\s*255\s*,\s*255\s*,\s*255\s*,\s*[0-9.]+\s*\)|(?<![-a-z.])white\b)/i,
        mixOf('--wenku-outline', alpha >= 1 ? 0.42 : alpha),
      );
      out.push(
        `${indent}${prop}: ${replaced}${tail} ${indent}/* Kotlin: WenkuTokens.kt:260 outline */`,
      );
      bump('O1 border→outline');
      touched += 1;
      continue;
    }

    if (prop === 'color') {
      const alpha = alphaOf(value);
      if (onAccent || hasDarkBg) {
        kept.push({ selector, prop, value, why: onAccent ? 'on-accent 选择器' : '规则块含深色/主色背景' });
        out.push(rawLine);
        continue;
      }
      if (alpha >= 1) {
        out.push(
          `${indent}color: var(--wenku-ink)${tail} ${indent}/* Kotlin: WenkuTokens.kt:35 InkLight / :44 InkDark */`,
        );
        bump('F2 color→ink');
      } else {
        out.push(
          `${indent}color: ${mixOf('--wenku-ink', alpha)}${tail} ${indent}/* Kotlin: WenkuGlass.kt:143 ink@${String(alpha)} */`,
        );
        bump('F2b color→ink@alpha');
      }
      touched += 1;
      continue;
    }

    if (prop === 'background' || prop === 'background-color') {
      const alpha = alphaOf(value);
      const isWhiteValue = /^#fff(f{3})?;?$|^white;?$/i.test(value) || /^rgba\(\s*255\s*,\s*255\s*,\s*255/i.test(value);
      if (!isWhiteValue && /var\(--[a-z-]+,\s*#fff/i.test(value)) {
        const replaced = value.replace(/#fff\b|#ffffff\b/i, 'var(--wenku-panel)');
        out.push(
          `${indent}${prop}: ${replaced}${tail} ${indent}/* Kotlin: WenkuTokens.kt:33 PanelLight / :39 PanelDark */`,
        );
        bump('B1b fallback→panel');
        touched += 1;
        continue;
      }
      if (alpha >= 1) {
        const target = isPage && !isSurface ? '--wenku-paper' : '--wenku-panel';
        const kotlin =
          target === '--wenku-paper'
            ? 'WenkuTokens.kt:32 PaperLight / :38 PaperDark'
            : 'WenkuTokens.kt:33 PanelLight / :39 PanelDark';
        out.push(`${indent}${prop}: var(${target})${tail} ${indent}/* Kotlin: ${kotlin} */`);
        bump(target === '--wenku-paper' ? 'B2 bg→paper' : 'B1 bg→panel');
      } else if (alpha >= 0.66) {
        out.push(
          `${indent}${prop}: ${mixOf('--wenku-panel', alpha)}${tail} ${indent}/* Kotlin: WenkuGlass.kt:157 panel@${String(alpha)} */`,
        );
        bump('B3 bg→panel@alpha');
      } else {
        out.push(
          `${indent}${prop}: ${mixOf('--wenku-raised', alpha)}${tail} ${indent}/* Kotlin: WenkuTokens.kt:258 raised@${String(alpha)} */`,
        );
        bump('B4 bg→raised@alpha');
      }
      touched += 1;
      continue;
    }

    if (prop.startsWith('--')) {
      const alpha = alphaOf(value);
      if (/ink|text|fg|on-/i.test(prop)) {
        out.push(
          `${indent}${prop}: var(--wenku-ink)${tail} ${indent}/* Kotlin: WenkuTokens.kt:35 InkLight / :44 InkDark */`,
        );
        bump('V1 var→ink');
      } else if (alpha >= 0.66) {
        out.push(
          `${indent}${prop}: ${mixOf('--wenku-panel', alpha)}${tail} ${indent}/* Kotlin: WenkuGlass.kt:157 panel@${String(alpha)} */`,
        );
        bump('V2 var→panel');
      } else {
        out.push(
          `${indent}${prop}: ${mixOf('--wenku-raised', alpha)}${tail} ${indent}/* Kotlin: WenkuTokens.kt:258 raised */`,
        );
        bump('V3 var→raised');
      }
      touched += 1;
      continue;
    }

    out.push(rawLine);
  }

  return { lines: out, touched };
}

/** 逐文件处理：块边界在去注释视图上算，输出用原始行。 */
function processFile(text) {
  const code = stripComments(text);
  const origLines = text.split('\n');
  const codeLines = code.split('\n');
  const result = [];
  let i = 0;
  let totalTouched = 0;
  while (i < origLines.length) {
    const codeLine = codeLines[i] ?? '';
    const braceAt = codeLine.indexOf('{');
    if (braceAt >= 0 && !codeLine.trim().startsWith('@')) {
      const selector = codeLine.slice(0, braceAt).trim();
      let depth = 0;
      for (const ch of codeLine) {
        if (ch === '{') depth += 1;
        else if (ch === '}') depth -= 1;
      }
      const bodyCode = [];
      const bodyOrig = [];
      let j = i + 1;
      for (; j < codeLines.length && depth > 0; j += 1) {
        const cl = codeLines[j] ?? '';
        for (const ch of cl) {
          if (ch === '{') depth += 1;
          else if (ch === '}') depth -= 1;
        }
        if (depth <= 0) break;
        bodyCode.push(cl);
        bodyOrig.push(origLines[j] ?? '');
      }
      const { lines: newBody, touched } = processRule(selector, bodyCode, bodyOrig);
      totalTouched += touched;
      result.push(origLines[i]);
      result.push(...newBody);
      if (j < origLines.length) {
        result.push(origLines[j]);
        i = j + 1;
      } else {
        i = j;
      }
      continue;
    }
    result.push(origLines[i]);
    i += 1;
  }
  return { text: result.join('\n'), touched: totalTouched };
}

const files = fs.readdirSync(stylesDir).filter((f) => f.endsWith('.css'));
let grand = 0;
const perFile = {};
for (const file of files) {
  const full = path.join(stylesDir, file);
  const before = fs.readFileSync(full, 'utf8');
  const { text, touched } = processFile(before);
  if (touched > 0) {
    perFile[file] = touched;
    grand += touched;
    if (WRITE) fs.writeFileSync(full, text, 'utf8');
  }
}

console.log('══ 改写统计 ══');
for (const [k, v] of Object.entries(stats).sort((a, b) => b[1] - a[1])) {
  console.log(`  ${k.padEnd(24)} ${String(v)}`);
}
console.log(`\n共改写 ${String(grand)} 处，涉及 ${String(Object.keys(perFile).length)} 个文件`);
for (const [f, n] of Object.entries(perFile).sort((a, b) => b[1] - a[1])) {
  console.log(`  ${f.padEnd(28)} ${String(n)}`);
}
if (!WRITE) console.log('（未加 --write，未落盘）');
console.log(`\n══ 保留的白 ${String(kept.length)} 处（按原因归类）══`);
const byWhy = {};
for (const k of kept) {
  const key = k.why.startsWith('optics') ? k.why : k.why;
  byWhy[key] = (byWhy[key] ?? 0) + 1;
}
for (const [k, v] of Object.entries(byWhy).sort((a, b) => b[1] - a[1])) {
  console.log(`  ${k.padEnd(30)} ${String(v)}`);
}
