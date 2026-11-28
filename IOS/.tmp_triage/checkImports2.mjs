import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const exts = ['.ts', '.tsx', '.d.ts', '.js', '.mjs', '.json', '.css'];

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
      walk(p, out);
    } else if (/\.(ts|tsx)$/.test(e.name) && !e.name.endsWith('.d.ts')) out.push(p);
  }
  return out;
}

const VITE_SUFFIX = /\?(raw|url|worker|inline|worker&inline)\b/;

function resolveModule(fromFile, spec) {
  if (VITE_SUFFIX.test(spec)) return 'vite-suffix';
  const base = path.resolve(path.dirname(fromFile), spec);
  const cands = [base];
  for (const e of exts) cands.push(base + e);
  for (const e of exts) cands.push(path.join(base, 'index' + e));
  for (const c of cands) if (fs.existsSync(c) && fs.statSync(c).isFile()) return c;
  return null;
}

// strip block + line comments, and string/template literals' content is left alone
function stripComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/(^|[^:\w])\/\/[^\n]*/g, (m, p1) => p1 + ' '.repeat(m.length - p1.length));
}

const exportCache = new Map();
function exportsOf(file) {
  if (exportCache.has(file)) return exportCache.get(file);
  const raw = fs.readFileSync(file, 'utf8');
  const src = stripComments(raw);
  const names = new Set();
  let star = false;
  const decl = /export\s+(?:declare\s+)?(?:default\s+)?(?:abstract\s+)?(?:async\s+)?(?:function\s*\*?|const|let|var|class|interface|type|enum|namespace)\s+([A-Za-z0-9_$]+)/g;
  for (const m of src.matchAll(decl)) names.add(m[1]);
  // export { a, b as c } [from '...']  (may span lines)
  for (const m of src.matchAll(/export\s+(?:type\s+)?\{([\s\S]*?)\}\s*(?:from\s*['"][^'"]+['"])?/g)) {
    for (const part of m[1].split(',')) {
      const t = part.trim().replace(/^type\s+/, '');
      if (!t) continue;
      const as = t.split(/\s+as\s+/);
      const alias = (as[1] || as[0]).trim();
      if (alias && alias !== 'default') names.add(alias);
    }
  }
  for (const m of src.matchAll(/export\s+\*\s*(?:as\s+[A-Za-z0-9_$]+\s*)?from/g)) star = true;
  const res = { names, star };
  exportCache.set(file, res);
  return res;
}

function scan(files) {
  const unresolved = [];
  const missing = [];
  for (const f of files) {
    const raw = fs.readFileSync(f, 'utf8');
    const src = stripComments(raw);
    const rel = path.relative(ROOT, f).replace(/\\/g, '/');
    const importRe = /import\s+(?:type\s+)?(?:([A-Za-z0-9_$]+)\s*,?\s*)?(?:\{([\s\S]*?)\})?\s*from\s*['"]([^'"]+)['"]/g;
    for (const m of src.matchAll(importRe)) {
      const named = m[2];
      const spec = m[3];
      if (!spec.startsWith('.')) continue;
      const lineNo = src.slice(0, m.index).split('\n').length;
      const target = resolveModule(f, spec);
      if (target === 'vite-suffix') continue;
      if (!target) {
        unresolved.push(`${rel}:${lineNo}  UNRESOLVED  ${spec}`);
        continue;
      }
      if (!named || !/\.(ts|tsx)$/.test(target)) continue;
      const { names, star } = exportsOf(target);
      if (star) continue;
      for (const part of named.split(',')) {
        let t = part.trim().replace(/^type\s+/, '');
        if (!t) continue;
        const sym = t.split(/\s+as\s+/)[0].trim();
        if (!sym || sym === 'default') continue;
        if (!names.has(sym)) {
          const tRel = path.relative(ROOT, target).replace(/\\/g, '/');
          missing.push(`${rel}:${lineNo}  '${sym}' not exported by ${tRel}`);
        }
      }
    }
  }
  return { unresolved, missing };
}

const srcFiles = walk(path.join(ROOT, 'src'));
const a = scan(srcFiles);
console.log('=== src/ : UNRESOLVED RELATIVE IMPORTS ===');
console.log(a.unresolved.length ? a.unresolved.join('\n') : '(none)');
console.log('\n=== src/ : SYMBOLS NOT EXPORTED BY TARGET ===');
console.log(a.missing.length ? a.missing.join('\n') : '(none)');
console.log(`\nsrc scanned=${srcFiles.length} unresolved=${a.unresolved.length} missingSymbols=${a.missing.length}`);

const testFiles = walk(path.join(ROOT, 'tests'));
const b = scan(testFiles);
console.log('\n=== tests/ : UNRESOLVED RELATIVE IMPORTS ===');
console.log(b.unresolved.length ? b.unresolved.join('\n') : '(none)');
console.log('\n=== tests/ : SYMBOLS NOT EXPORTED BY TARGET ===');
console.log(b.missing.length ? b.missing.join('\n') : '(none)');
console.log(`\ntests scanned=${testFiles.length} unresolved=${b.unresolved.length} missingSymbols=${b.missing.length}`);
