import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';

const ROOT = process.cwd();
const out = execSync('git status --short', { encoding: 'utf8' });
const modified = new Set();
const untracked = [];
for (const line of out.split(/\r?\n/)) {
  if (!line.trim()) continue;
  const code = line.slice(0, 2);
  const p = line.slice(3).trim().replace(/^"|"$/g, '').replace(/\\/g, '/');
  if (code === ' M') modified.add(p);
  if (code === '??') untracked.push(p);
}

const testFiles = untracked.filter((p) => /^tests\/.*\.(ts|tsx)$/.test(p));

function walk(dir, acc = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, acc);
    else if (/\.(ts|tsx)$/.test(e.name)) acc.push(p);
  }
  return acc;
}
const allTests = [...new Set([...testFiles, ...walk(path.join(ROOT, 'tests')).map((p) => path.relative(ROOT, p).replace(/\\/g, '/'))])];

const rows = [];
for (const t of allTests) {
  const abs = path.join(ROOT, t);
  if (!fs.existsSync(abs)) continue;
  const src = fs.readFileSync(abs, 'utf8');
  // literal file paths asserted on, e.g. repoText('src/core/x.ts') or readFileSync('src/...')
  const hits = new Set();
  for (const m of src.matchAll(/['"`]((?:\.\.\/|\.\/)?src\/[A-Za-z0-9_./-]+\.(?:ts|tsx|css|json))['"`]/g)) {
    let p = m[1];
    if (p.startsWith('../IOS/')) p = p.slice(7);
    if (p.startsWith('./') || p.startsWith('../')) continue;
    hits.add(p);
  }
  const touched = [...hits].filter((p) => modified.has(p));
  if (touched.length) rows.push({ test: t, newTest: testFiles.includes(t), touched });
}

const newOnes = rows.filter((r) => r.newTest);
console.log(`=== NEW untracked tests asserting on MODIFIED source files: ${newOnes.length} ===`);
for (const r of newOnes) console.log(`${r.test}\n    asserts on: ${r.touched.join(', ')}`);
console.log(`\n=== pre-existing tracked tests asserting on MODIFIED files: ${rows.length - newOnes.length} (not listed) ===`);
