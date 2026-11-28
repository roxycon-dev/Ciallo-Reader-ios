import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const roots = ['src'];
const exts = ['.ts', '.tsx', '.d.ts', '.js', '.mjs', '.json'];

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
      walk(p, out);
    } else if (/\.(ts|tsx)$/.test(e.name) && !e.name.endsWith('.d.ts')) {
      out.push(p);
    }
  }
  return out;
}

function resolveModule(fromFile, spec) {
  const base = path.resolve(path.dirname(fromFile), spec);
  const cands = [];
  if (/\.(ts|tsx|js|mjs|json|css)$/.test(spec)) cands.push(base);
  for (const e of exts) cands.push(base + e);
  for (const e of exts) cands.push(path.join(base, 'index' + e));
  for (const c of cands) if (fs.existsSync(c) && fs.statSync(c).isFile()) return c;
  return null;
}

const files = roots.flatMap((r) => walk(path.join(ROOT, r)));

// Collect exports per file.
const exportCache = new Map();
function exportsOf(file) {
  if (exportCache.has(file)) return exportCache.get(file);
  const src = fs.readFileSync(file, 'utf8');
  const names = new Set();
  let star = false;
  for (const m of src.matchAll(/^\s*export\s+(?:declare\s+)?(?:async\s+)?(?:function|const|let|var|class|interface|type|enum)\s+([A-Za-z0-9_$]+)/gm)) names.add(m[1]);
  for (const m of src.matchAll(/^\s*export\s+(?:default)\s+(?:async\s+)?(?:function|class)\s+([A-Za-z0-9_$]+)/gm)) names.add(m[1]);
  for (const m of src.matchAll(/^\s*export\s*\{([^}]*)\}/gm)) {
    for (const part of m[1].split(',')) {
      const t = part.trim();
      if (!t) continue;
      const as = t.split(/\s+as\s+/);
      const alias = (as[1] || as[0]).trim();
      if (alias && alias !== 'default') names.add(alias);
    }
  }
  for (const m of src.matchAll(/^\s*export\s+(?:\*\s*from|\*\s*as\s+[A-Za-z0-9_$]+\s+from)/gm)) star = true;
  const res = { names, star };
  exportCache.set(file, res);
  return res;
}

const unresolved = [];
const missingSymbols = [];

for (const f of files) {
  const src = fs.readFileSync(f, 'utf8');
  const rel = path.relative(ROOT, f).replace(/\\/g, '/');
  const lines = src.split(/\r?\n/);
  const importRe = /import\s+(type\s+)?(?:([A-Za-z0-9_$]+)\s*,?\s*)?(?:\{([^}]*)\})?\s*from\s*['"]([^'"]+)['"]/g;
  for (const m of src.matchAll(importRe)) {
    const named = m[3];
    const spec = m[4];
    if (!spec.startsWith('.')) continue;
    const lineNo = src.slice(0, m.index).split(/\r?\n/).length;
    const target = resolveModule(f, spec);
    if (!target) {
      unresolved.push(`${rel}:${lineNo}  UNRESOLVED  ${spec}`);
      continue;
    }
    if (!named || !/\.(ts|tsx)$/.test(target)) continue;
    const { names, star } = exportsOf(target);
    if (star) continue;
    for (const part of named.split(',')) {
      let t = part.trim();
      if (!t) continue;
      if (t.startsWith('type ')) t = t.slice(5).trim();
      const sym = t.split(/\s+as\s+/)[0].trim();
      if (!sym || sym === 'default') continue;
      if (!names.has(sym)) {
        const tRel = path.relative(ROOT, target).replace(/\\/g, '/');
        missingSymbols.push(`${rel}:${lineNo}  '${sym}' not exported by ${tRel}  (${lines[lineNo - 1]?.trim().slice(0, 160) ?? ''})`);
      }
    }
  }
}

console.log('=== UNRESOLVED RELATIVE IMPORTS ===');
console.log(unresolved.length ? unresolved.join('\n') : '(none)');
console.log('\n=== IMPORTS OF SYMBOLS NOT EXPORTED BY TARGET ===');
console.log(missingSymbols.length ? missingSymbols.join('\n') : '(none)');
console.log(`\nscanned ${files.length} files; unresolved=${unresolved.length}; missingSymbols=${missingSymbols.length}`);
