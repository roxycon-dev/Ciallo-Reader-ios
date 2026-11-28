import { readFileSync, writeFileSync } from 'node:fs';
const f = 'tests/unit/wenkuSectionHeader.test.tsx';
let s = readFileSync(f, 'utf8');
const eol = s.includes('\r\n') ? '\r\n' : '\n';

const before = [
  "    const css = sourceText('src/styles/wenku.css');",
  "    const block = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce: reduce) {\\n  .wenku-section-header--reveal'));",
].join(eol);
// 用真实锚点（上面的写法是笔误，直接按文件里的原样定位）
const realBefore = "    const css = sourceText('src/styles/wenku.css');" + eol +
  "    const block = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce) {\\n  .wenku-section-header--reveal'));";
if (!s.includes(realBefore)) throw new Error('assert anchor missing');

/**
 * 定位必须**与行尾无关**：`src/styles/wenku.css` 在仓库里是 CRLF，而 git 的换行
 * 归一化会让同一份文件在不同检出上分别是 LF / CRLF（本项目 `docs/NEXT_SESSION_PROMPT.md`
 * 的「已知的坑」第 1 条就是这个）。上一版把 `\n` 写死，一旦检出是 CRLF 就永远 indexOf 到 -1，
 * 于是 `block` 变成整个文件尾部、断言失败。
 *
 * 改为「先找 `@media` 出现位置，再验证紧随其后的选择器（允许任意空白）」。
 */
const realAfter = [
  "    const css = sourceText('src/styles/wenku.css');",
  "    // 行尾无关定位：wenku.css 在仓库里是 CRLF，写死 '\\n' 会在 CRLF 检出上永远匹配不到",
  "    // （本项目 docs/NEXT_SESSION_PROMPT.md「已知的坑」第 1 条）。",
  "    const reducedMotionAt = [...css.matchAll(/@media \\(prefers-reduced-motion: reduce\\) \\{/g)]",
  "      .map((match) => match.index ?? -1)",
  "      .find((index) => index >= 0 && /^\\s*\\.wenku-section-header--reveal/.test(css.slice(index + 1).replace(/^[^{]*\\{/, '')));",
  "    expect(reducedMotionAt).toBeDefined();",
  "    const block = css.slice(reducedMotionAt);",
  "    expect(block.length).toBeGreaterThan(0);",
  "    expect(block).toContain('animation: none;');",
].join(eol);

s = s.replace(realBefore + eol + "    expect(block.length).toBeGreaterThan(0);" + eol + "    expect(block).toContain('animation: none;');", realAfter);
writeFileSync(f, s, 'utf8');
console.log('patched');
