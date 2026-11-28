import { readFileSync } from 'node:fs';
const s = readFileSync('scripts/capture-screens-8-13.mjs', 'utf8').split('\n');
const i = s.findIndex((l) => l.includes('async function importOnce'));
console.log(s.slice(i, i + 40).map((l, k) => `${i + 1 + k}: ${l}`).join('\n'));
