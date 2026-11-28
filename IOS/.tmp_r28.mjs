import { readFileSync } from 'node:fs';
const s = readFileSync('.tmp_iso.mjs', 'utf8').split('\n');
const i = s.findIndex((l) => l.includes('addInitScript'));
console.log(s.slice(i - 3, i + 6).map((l, k) => `${i - 2 + k}: ${l}`).join('\n'));
console.log('--- capture-screens order ---');
const t = readFileSync('scripts/capture-screens-8-13.mjs', 'utf8').split('\n');
const j = t.findIndex((l) => l.includes('addInitScript'));
console.log(t.slice(j - 4, j + 6).map((l, k) => `${j - 3 + k}: ${l}`).join('\n'));
