// Triage-only: validate every DECL_ANCHORS entry in scripts/parityLedger.mjs the way
// resolveAnchor() does (exists -> in range -> line is code -> symbol within ±3 lines),
// so we see the FULL extent instead of only the first throw.
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const led = fs.readFileSync(path.join(ROOT, 'scripts/parityLedger.mjs'), 'utf8');
const start = led.indexOf('const DECL_ANCHORS = {');
const end = led.indexOf('\n};', start);
const block = led.slice(start, end);

const entryRe = /'([^']+)':\s*\{\s*target:\s*'([^']+)',\s*line:\s*(\d+),\s*symbol:\s*'([^']+)',?\s*\}/g;
const anchors = [];
for (const m of block.matchAll(entryRe)) {
  anchors.push({ key: m[1], target: m[2], line: Number(m[3]), symbol: m[4] });
}

const fileCache = new Map();
function lines(file) {
  if (!fileCache.has(file)) {
    const abs = path.join(ROOT, file);
    if (!fs.existsSync(abs)) { fileCache.set(file, null); return null; }
    fileCache.set(file, fs.readFileSync(abs, 'utf8').split(/\r?\n/));
  }
  return fileCache.get(file);
}

// crude but faithful: a line is "code" if, after trim, it is non-empty and does not
// start with // , /* , * , or */ and is not pure punctuation-only comment remnant
function isCodeLine(raw) {
  const t = raw.trim();
  if (!t) return false;
  if (t.startsWith('//') || t.startsWith('/*') || t.startsWith('*') || t.startsWith('*/')) return false;
  return true;
}

const failures = [];
for (const a of anchors) {
  const ls = lines(a.target);
  if (!ls) { failures.push({ ...a, why: 'target file missing' }); continue; }
  if (a.line < 1 || a.line > ls.length) { failures.push({ ...a, why: `line out of range (file has ${ls.length} lines)` }); continue; }
  const raw = ls[a.line - 1];
  if (!isCodeLine(raw)) {
    // find where the symbol actually is, to make the fix concrete
    const hits = [];
    ls.forEach((L, i) => { if (new RegExp(`(?:function|const|class|interface|type|enum|let|var)\\s+${a.symbol}\\b`).test(L)) hits.push(i + 1); });
    failures.push({ ...a, why: `not a code line (raw: ${JSON.stringify(raw.trim())})`, symbolAt: hits });
    continue;
  }
  const lo = Math.max(0, a.line - 4);
  const hi = Math.min(ls.length, a.line + 3);
  const window = ls.slice(lo, hi).join('\n');
  if (!window.includes(a.symbol)) {
    const hits = [];
    ls.forEach((L, i) => { if (L.includes(a.symbol)) hits.push(i + 1); });
    failures.push({ ...a, why: `symbol not within ±3 lines`, symbolAt: hits });
  }
}

const out = { totalAnchors: anchors.length, failures };
fs.writeFileSync(path.join(ROOT, '.tmp_triage_ux', 'anchors.json'), JSON.stringify(out, null, 2), 'utf8');
console.log(`totalAnchors=${anchors.length} failures=${failures.length}`);
for (const f of failures) {
  console.log(`\nFAIL ${f.key}`);
  console.log(`  ${f.target}:${f.line}  symbol='${f.symbol}'`);
  console.log(`  why: ${f.why}`);
  if (f.symbolAt && f.symbolAt.length) console.log(`  symbol actually at line(s): ${f.symbolAt.join(', ')}`);
}
