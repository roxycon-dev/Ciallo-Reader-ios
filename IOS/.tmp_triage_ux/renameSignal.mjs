// Triage-only: for NEW (untracked) tests, find imports that cannot resolve at all,
// or that name a symbol the target module no longer exports. Also check whether any
// still-tracked file imports a path that git says is DELETED. Both are the classic
// half-applied-rename signature.
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const raw = execSync('git status --short', { cwd: ROOT, encoding: 'utf8' }).split(/\r?\n/).filter(Boolean);

const modified = new Set();
const untracked = [];
const deleted = new Set();
for (const line of raw) {
  const st = line.slice(0, 2).trim();
  const p = line.slice(3).trim().replace(/^"|"$/g, '').replace(/\\/g, '/');
  if (st === 'M' || st === 'MM' || st === 'AM') modified.add(p);
  else if (st === 'D') deleted.add(p);
  else if (st === '??') untracked.push(p);
}

const untrackedFiles = [];
for (const u of untracked) {
  const abs = path.join(ROOT, u);
  let st;
  try { st = fs.statSync(abs); } catch { continue; }
  if (st.isDirectory()) {
    const stack = [abs];
    while (stack.length) {
      const d = stack.pop();
      for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, ent.name);
        if (ent.isDirectory()) stack.push(p);
        else untrackedFiles.push(path.relative(ROOT, p).replace(/\\/g, '/'));
      }
    }
  } else untrackedFiles.push(u);
}

const isTest = f => /\.(test|spec)\.(ts|tsx|mjs|js)$/.test(f);
const newTests = untrackedFiles.filter(isTest);

function strip(src) {
  let out = ''; let i = 0; const n = src.length; let mode = 'code';
  while (i < n) {
    const ch = src[i]; const nx = src[i + 1];
    if (mode === 'code') {
      if (ch === '/' && nx === '/') { mode = 'line'; out += '  '; i += 2; continue; }
      if (ch === '/' && nx === '*') { mode = 'block'; out += '  '; i += 2; continue; }
      if (ch === "'") { mode = 'sq'; out += ch; i++; continue; }
      if (ch === '"') { mode = 'dq'; out += ch; i++; continue; }
      if (ch === '`') { mode = 'tpl'; out += ch; i++; continue; }
      out += ch; i++; continue;
    }
    if (mode === 'line') { if (ch === '\n') { mode = 'code'; out += '\n'; } else out += ' '; i++; continue; }
    if (mode === 'block') { if (ch === '*' && nx === '/') { mode = 'code'; out += '  '; i += 2; continue; } out += ch === '\n' ? '\n' : ' '; i++; continue; }
    if (mode === 'tpl') { if (ch === '\\') { out += ch + (nx ?? ''); i += 2; continue; } if (ch === '`') { mode = 'code'; out += ch; i++; continue; } out += ch; i++; continue; }
    if (ch === '\\') { out += ch + (nx ?? ''); i += 2; continue; }
    if ((mode === 'sq' && ch === "'") || (mode === 'dq' && ch === '"')) { mode = 'code'; out += ch; i++; continue; }
    if (ch === '\n') { mode = 'code'; out += '\n'; i++; continue; }
    out += ch; i++;
  }
  return out;
}

const EXPORT_RE = [
  /\bexport\s+(?:declare\s+)?(?:abstract\s+)?(?:const|let|var|function|class|interface|type|enum)\s+([A-Za-z_$][\w$]*)/g,
  /\bexport\s+(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)/g,
];
const RE_EXPORT_LIST = /\bexport\s+(?:type\s+)?\{([^}]*)\}(\s*from\s*['"]([^'"]+)['"])?/g;
const RE_EXPORT_STAR = /\bexport\s+(?:type\s+)?\*\s*(?:as\s+\w+\s*)?from\s*['"]([^'"]+)['"]/g;

const CAND = b => [b, b + '.ts', b + '.tsx', b + '.mjs', b + '/index.ts', b + '/index.tsx'];

function resolve(spec, fromRel) {
  let base;
  if (spec.startsWith('.')) base = path.posix.normalize(path.posix.join(path.posix.dirname(fromRel), spec));
  else if (spec.startsWith('@/')) base = 'src/' + spec.slice(2);
  else if (spec.startsWith('@core/')) base = 'src/core/' + spec.slice(6);
  else if (spec.startsWith('@ui/')) base = 'src/ui/' + spec.slice(4);
  else if (spec.startsWith('@platform/')) base = 'src/platform/' + spec.slice(10);
  else return { kind: 'bare' };
  if (/[?&]/.test(spec)) return { kind: 'virtual' };
  for (const c of CAND(base)) {
    try { if (fs.statSync(path.join(ROOT, c)).isFile()) return { kind: 'file', file: c }; } catch {}
  }
  return { kind: 'missing', base };
}

const exportCache = new Map();
function exportsOf(file, seen = new Set()) {
  if (exportCache.has(file)) return exportCache.get(file);
  if (seen.has(file)) return { names: new Set(), star: false };
  seen.add(file);
  const code = strip(fs.readFileSync(path.join(ROOT, file), 'utf8'));
  const names = new Set();
  for (const re of EXPORT_RE) for (const m of code.matchAll(re)) names.add(m[1]);
  let star = false;
  for (const m of code.matchAll(RE_EXPORT_STAR)) {
    star = true;
    const r = resolve(m[1], file);
    if (r.kind === 'file') for (const nm of exportsOf(r.file, seen).names) names.add(nm);
  }
  for (const m of code.matchAll(RE_EXPORT_LIST)) {
    for (const part of m[1].split(',')) {
      let seg = part.trim(); if (!seg) continue;
      seg = seg.replace(/^type\s+/, '');
      const as = seg.split(/\s+as\s+/);
      const exported = (as[1] ?? as[0]).trim();
      if (exported && exported !== 'default') names.add(exported);
    }
    // re-export list with a `from` clause
    if (m[3]) {
      const r = resolve(m[3], file);
      if (r.kind === 'file') for (const nm of exportsOf(r.file, seen).names) names.add(nm);
    }
  }
  const res = { names, star };
  exportCache.set(file, res);
  return res;
}

const RE_IMPORT = /\bimport\s+(?:type\s+)?([^;]*?)\s*from\s*['"]([^'"]+)['"]/g;
const lineOf = (code, idx) => { let n = 1; for (let i = 0; i < idx && i < code.length; i++) if (code[i] === '\n') n++; return n; };

const missingModule = [];
const missingSymbol = [];
const deletedStillImported = [];

function scanFiles(files, opts) {
  for (const f of files) {
    let code; try { code = strip(fs.readFileSync(path.join(ROOT, f), 'utf8')); } catch { continue; }
    for (const m of code.matchAll(RE_IMPORT)) {
      const clause = m[1].trim();
      const spec = m[2];
      const r = resolve(spec, f);
      const line = lineOf(code, m.index);
      if (r.kind === 'missing') {
        missingModule.push({ file: f, line, spec, base: r.base });
        continue;
      }
      if (r.kind === 'bare' || r.kind === 'virtual') continue;
      const named = clause.match(/\{([\s\S]*)\}/);
      if (!named) continue;
      const exp = exportsOf(r.file);
      if (exp.star) continue;
      for (const part of named[1].split(',')) {
        let seg = part.trim(); if (!seg) continue;
        seg = seg.replace(/^type\s+/, '');
        const nm = seg.split(/\s+as\s+/)[0].trim();
        if (!nm) continue;
        if (!exp.names.has(nm)) {
          missingSymbol.push({ file: f, line, spec, target: r.file, symbol: nm, targetModified: modified.has(r.file), testIsNew: opts.newTest });
        }
      }
    }
  }
}

scanFiles(newTests, { newTest: true });

// deleted files still imported by anything tracked
const trackedSrc = [];
(function walk(dir) {
  for (const ent of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const rel = dir + '/' + ent.name;
    if (ent.isDirectory()) { if (!/node_modules|\.tmp|dist/.test(ent.name)) walk(rel); }
    else if (/\.(ts|tsx|mjs)$/.test(ent.name)) trackedSrc.push(rel);
  }
})('src');
for (const f of trackedSrc) {
  let code; try { code = strip(fs.readFileSync(path.join(ROOT, f), 'utf8')); } catch { continue; }
  for (const m of code.matchAll(RE_IMPORT)) {
    const r = resolve(m[2], f);
    if (r.kind !== 'missing') continue;
    // is the missing target one of the deleted paths?
    for (const d of deleted) {
      const db = d.replace(/\.(ts|tsx)$/, '');
      if (r.base === db || r.base === d) deletedStillImported.push({ file: f, line: lineOf(code, m.index), spec: m[2], deleted: d });
    }
  }
}

const out = {
  counts: { modified: modified.size, deleted: deleted.size, newTestFiles: newTests.length, trackedSrc: trackedSrc.length },
  newTestMissingModule: missingModule,
  newTestMissingSymbol: missingSymbol,
  deletedStillImported,
};
fs.writeFileSync(path.join(ROOT, '.tmp_triage_ux', 'renameSignal.json'), JSON.stringify(out, null, 2), 'utf8');
console.log(JSON.stringify(out.counts));
console.log(`\n--- NEW untracked tests importing a path that does not exist (${missingModule.length}) ---`);
for (const x of missingModule) console.log(`${x.file}:${x.line}  imports '${x.spec}'  (resolved base '${x.base}' not found)`);
console.log(`\n--- NEW untracked tests importing a symbol the module no longer exports (${missingSymbol.length}) ---`);
for (const x of missingSymbol) console.log(`${x.file}:${x.line}  {${x.symbol}} from '${x.spec}' -> ${x.target}${x.targetModified ? '  [TARGET IS MODIFIED]' : ''}`);
console.log(`\n--- DELETED files still imported (${deletedStillImported.length}) ---`);
for (const x of deletedStillImported) console.log(`${x.file}:${x.line} imports '${x.spec}' but ${x.deleted} was deleted`);

console.log('\n--- deleted paths (first 25) ---');
console.log([...deleted].slice(0, 25).join('\n'));

