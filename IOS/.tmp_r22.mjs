import { readFileSync } from 'node:fs';
const s = readFileSync('scripts/make-side-by-side.mjs', 'utf8');
const i = s.indexOf('/**\n * Tab 栏的上下边界');
console.log(s.slice(i, i + 1200));
