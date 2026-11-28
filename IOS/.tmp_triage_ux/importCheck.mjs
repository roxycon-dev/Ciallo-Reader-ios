// Triage-only: detect imports of symbols that the target module no longer exports.
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const SRC = path.join(ROOT, 'src');

const files = [];
(function walk(dir) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(p);
    else if (/\.(ts|tsx)$/.test(ent.name)) files.push(p);
  }
})(SRC);

const readCache = new Map();
function read(p) {
  if (!readCache.has(p)) readCache.set(p, fs.readFileSync(p, 'utf8'));
  return readCache.get(p);
}

// Remove comments only, keeping string literals intact (import specifiers live in
// strings and must survive). Line count is preserved.
function strip(src) {
  let out = '';
  let i = 0;
  const n = src.length;
  let mode = 'code';
  while (i < n) {
    const ch = src[i];
    const nx = src[i + 1];
    if (mode === 'code') {
      if (ch === '/' && nx === '/') { mode = 'line'; out += '  '; i += 2; continue; }
      if (ch === '/' && nx === '*') { mode = 'block'; out += '  '; i += 2; continue; }
      if (ch === "'") { mode = 'sq'; out += ch; i++; continue; }
      if (ch === '"') { mode = 'dq'; out += ch; i++; continue; }
      if (ch === '`') { mode = 'tpl'; out += ch; i++; continue; }
      out += ch; i++; continue;
    }
    if (mode === 'line') {
      if (ch === '\n') { mode = 'code'; out += '\n'; } else out += ' ';
      i++; continue;
    }
    if (mode === 'block') {
      if (ch === '*' && nx === '/') { mode = 'code'; out += '  '; i += 2; continue; }
      out += ch === '\n' ? '\n' : ' '; i++; continue;
    }
    if (mode === 'tpl') {
      if (ch === '\\') { out += ch + (nx ?? ''); i += 2; continue; }
      if (ch === '`') { mode = 'code'; out += ch; i++; continue; }
      out += ch; i++; continue;
    }
    if (ch === '\\') { out += ch + (nx ?? ''); i += 2; continue; }
    if ((mode === 'sq' && ch === "'") || (mode === 'dq' && ch === '"')) { mode = 'code'; out += ch; i++; continue; }
    if (ch === '\n') { mode = 'code'; out += '\n'; i++; continue; } // tolerate unterminated
    out += ch; i++;
  }
  return out;
}

const EXPORT_RE = [
  /\bexport\s+(?:declare\s+)?(?:abstract\s+)?(?:const|let|var|function|class|interface|type|enum)\s+([A-Za-z_$][\w$]*)/g,
  /\bexport\s+(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)/g,
  /\bexport\s+(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/g,
];
const RE_EXPORT_LIST = /\bexport\s+(?:type\s+)?\{([^}]*)\}(\s*from\s*['"]([^'"]+)['"])?/g;
const RE_EXPORT_STAR = /\bexport\s+(?:type\s+)?\*\s*(?:as\s+\w+\s*)?from\s*['"]([^'"]+)['"]/g;
const RE_HAS_DEFAULT = /\bexport\s+default\b/;

const exportCache = new Map();

function resolveSpecifier(spec, fromFile) {
  let base;
  if (spec.startsWith('@/')) base = path.join(SRC, spec.slice(2));
  else if (spec.startsWith('@core/')) base = path.join(SRC, 'core', spec.slice(6));
  else if (spec.startsWith('@ui/')) base = path.join(SRC, 'ui', spec.slice(4));
  else if (spec.startsWith('@platform/')) base = path.join(SRC, 'platform', spec.slice(10));
  else if (spec.startsWith('.')) base = path.resolve(path.dirname(fromFile), spec);
  else return null; // bare package
  const cands = [
    base, base + '.ts', base + '.tsx', base + '.d.ts',
    path.join(base, 'index.ts'), path.join(base, 'index.tsx'),
  ];
  for (const c of cands) {
    try { if (fs.statSync(c).isFile()) return c; } catch {}
  }
  // also map a .js specifier onto .ts source
  if (/\.js$/.test(base)) {
    const b2 = base.replace(/\.js$/, '');
    for (const c of [b2 + '.ts', b2 + '.tsx']) {
      try { if (fs.statSync(c).isFile()) return c; } catch {}
    }
  }
  return false; // unresolved
}

function exportsOf(file, seen = new Set()) {
  if (exportCache.has(file)) return exportCache.get(file);
  if (seen.has(file)) return { names: new Set(), star: false, def: false, listOnly: new Set() };
  seen.add(file);
  const code = strip(read(file));
  const names = new Set();
  for (const re of EXPORT_RE) for (const m of code.matchAll(re)) names.add(m[1]);
  let star = false;
  for (const m of code.matchAll(RE_EXPORT_STAR)) {
    star = true;
    const t = resolveSpecifier(m[1], file);
    if (t) for (const nm of exportsOf(t, seen).names) names.add(nm);
  }
  for (const m of code.matchAll(RE_EXPORT_LIST)) {
    for (const part of m[1].split(',')) {
      let seg = part.trim();
      if (!seg) continue;
      seg = seg.replace(/^type\s+/, '');
      const as = seg.split(/\s+as\s+/);
      const exported = (as[1] ?? as[0]).trim();
      if (exported && exported !== 'default') names.add(exported);
    }
  }
  const res = { names, star, def: RE_HAS_DEFAULT.test(code) };
  exportCache.set(file, res);
  return res;
}

const RE_IMPORT = /\bimport\s+(type\s+)?([^;]*?)\s+from\s*['"]([^'"]+)['"]/g;
const problems = [];
const unresolved = [];

for (const f of files) {
  const raw = read(f);
  const code = strip(raw);
  for (const m of code.matchAll(RE_IMPORT)) {
    const clause = m[2].trim();
    const spec = m[3];
    if (/[?&]/.test(spec)) continue; // Vite ?raw / ?worker / ?url virtual modules
    const target = resolveSpecifier(spec, f);
    if (target === null) continue;
    if (target === false) {
      unresolved.push({ file: path.relative(ROOT, f), line: lineOf(code, m.index), spec });
      continue;
    }
    const named = clause.match(/\{([\s\S]*)\}/);
    if (!named) continue;
    const exp = exportsOf(target);
    if (exp.star) continue;
    for (const part of named[1].split(',')) {
      let seg = part.trim();
      if (!seg) continue;
      seg = seg.replace(/^type\s+/, '');
      const nm = seg.split(/\s+as\s+/)[0].trim();
      if (!nm) continue;
      if (!exp.names.has(nm)) {
        problems.push({
          file: path.relative(ROOT, f),
          line: lineOf(code, m.index),
          spec,
          target: path.relative(ROOT, target),
          symbol: nm,
        });
      }
    }
  }
}

function lineOf(code, idx) {
  let n = 1;
  for (let i = 0; i < idx && i < code.length; i++) if (code[i] === '\n') n++;
  return n;
}

const out = {
  scannedFiles: files.length,
  missingExports: problems,
  unresolvedSpecifiers: unresolved,
};
const outDir = path.join(ROOT, '.tmp_triage_ux');
try {
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'importCheck.json'), JSON.stringify(out, null, 2), 'utf8');
} catch (e) {
  console.error('could not write json:', e.message);
}
console.log(`scanned=${files.length} missingExports=${problems.length} unresolved=${unresolved.length}`);
for (const p of problems) console.log(`${p.file}:${p.line}  imports {${p.symbol}} from '${p.spec}' -> ${p.target} (no such export)`);


