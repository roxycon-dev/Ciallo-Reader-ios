// Triage-only: find files that are BOTH modified (git) AND reached from a newly
// added untracked test. That combination usually means a half-applied rename.
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const raw = execSync('git status --short', { cwd: ROOT, encoding: 'utf8' }).split(/\r?\n/).filter(Boolean);

const modified = new Set();
const untracked = [];
let deleted = [];
for (const line of raw) {
  const st = line.slice(0, 2).trim();
  const p = line.slice(3).trim().replace(/^"|"$/g, '').replace(/\\/g, '/');
  if (st === 'M' || st === 'MM' || st === 'AM') modified.add(p);
  else if (st === 'D') deleted.push(p);
  else if (st === '??') untracked.push(p);
}

// expand untracked directories into files
const untrackedFiles = [];
for (const u of untracked) {
  const abs = path.join(ROOT, u);
  if (fs.existsSync(abs) && fs.statSync(abs).isDirectory()) {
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

const isTest = f => /(^tests\/|\/tests\/)/.test(f) || /\.(test|spec)\.(ts|tsx|mjs|js)$/.test(f);
const newTests = untrackedFiles.filter(isTest);

const RE_IMPORT = /\bimport\s+(?:type\s+)?(?:[^;]*?\sfrom\s*)?['"]([^'"]+)['"]/g;
const RE_REQUIRE = /\brequire\(\s*['"]([^'"]+)['"]\s*\)/g;

function resolve(spec, fromFile) {
  if (spec.startsWith('.')) {
    const base = path.posix.normalize(path.posix.join(path.posix.dirname(fromFile), spec));
    const cands = [base, base + '.ts', base + '.tsx', base + '/index.ts', base + '/index.tsx', base + '.mjs', base + '.js'];
    for (const c of cands) {
      try { if (fs.statSync(path.join(ROOT, c)).isFile()) return c; } catch {}
    }
    return null;
  }
  if (spec.startsWith('@/')) return resolve('./' + spec.slice(2), 'src/x.ts');
  if (spec.startsWith('@core/')) {
    const base = 'src/core/' + spec.slice(6);
    for (const c of [base, base + '.ts', base + '.tsx', base + '/index.ts']) {
      try { if (fs.statSync(path.join(ROOT, c)).isFile()) return c; } catch {}
    }
    return null;
  }
  return null;
}

const hits = [];
for (const t of newTests) {
  let code = '';
  try { code = fs.readFileSync(path.join(ROOT, t), 'utf8'); } catch { continue; }
  // also record whether the test mentions a deleted source
  const specs = new Set();
  for (const m of code.matchAll(RE_IMPORT)) specs.add(m[1]);
  for (const m of code.matchAll(RE_REQUIRE)) specs.add(m[1]);
  for (const s of specs) {
    const target = resolve(s, t);
    if (target && modified.has(target)) hits.push({ test: t, target, spec: s });
  }
}

// also: modified paths whose basename matches an untracked sibling (rename pairs)
const baseOf = f => path.posix.basename(f).replace(/\.(ts|tsx|mjs|js|md|kt|swift)$/, '');
const modByBase = new Map();
for (const m of modified) {
  const b = baseOf(m);
  if (!modByBase.has(b)) modByBase.set(b, []);
  modByBase.get(b).push(m);
}
const pairs = [];
for (const f of untrackedFiles) {
  const b = baseOf(f);
  const ms = modByBase.get(b);
  if (ms) for (const m of ms) if (m !== f) pairs.push({ untracked: f, modified: m });
}

const out = {
  counts: { modified: modified.size, untrackedEntries: untracked.length, untrackedFiles: untrackedFiles.length, newTests: newTests.length, deleted: deleted.length },
  modifiedReachedFromNewTests: hits,
  sameBasenamePairs: pairs,
  deletedSample: deleted.slice(0, 40),
};
fs.writeFileSync(path.join(ROOT, '.tmp_triage_ux', 'overlap.json'), JSON.stringify(out, null, 2), 'utf8');
console.log(JSON.stringify(out.counts));
console.log('--- modified files reached by a NEW untracked test ---');
for (const h of hits) console.log(`${h.target}   <-- ${h.test} (imports '${h.spec}')`);
console.log('--- same-basename modified/untracked pairs ---');
const seen = new Set();
for (const p of pairs) {
  const k = p.modified + '|' + p.untracked;
  if (seen.has(k)) continue;
  seen.add(k);
  console.log(`${p.modified}   <->   ${p.untracked}`);
}
