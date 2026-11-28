import { readFileSync } from 'node:fs';
const s = readFileSync('scripts/capture-all.mjs', 'utf8').split('\n');
const i = s.findIndex((l) => l.includes('captureOne(browser'));
console.log(s.slice(i - 4, i + 30).map((l, k) => `${i - 3 + k}: ${l}`).join('\n'));
