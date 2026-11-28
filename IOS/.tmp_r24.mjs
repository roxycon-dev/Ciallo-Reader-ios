import { readFileSync } from 'node:fs';
const s = readFileSync('scripts/capture-all.mjs', 'utf8').split('\n');
const i = s.findIndex((l) => l.includes('async function captureOne'));
console.log(s.slice(i, i + 75).map((l, k) => `${i + 1 + k}: ${l}`).join('\n'));
