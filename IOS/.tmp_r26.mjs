import { readFileSync } from 'node:fs';
const s = readFileSync('scripts/capture-all.mjs', 'utf8').split('\n');
const i = s.findIndex((l) => l.includes('for (const screen of SCREENS)'));
console.log(s.slice(i - 8, i + 30).map((l, k) => `${i - 7 + k}: ${l}`).join('\n'));
