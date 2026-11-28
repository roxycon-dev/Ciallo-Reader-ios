import { readFileSync } from 'node:fs';
const s = readFileSync('scripts/make-side-by-side.mjs', 'utf8');
const i = s.indexOf('const PROBES = [');
console.log(s.slice(i, i + 1900));
