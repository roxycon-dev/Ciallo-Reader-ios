import { readFileSync } from 'node:fs';
const s = readFileSync('tests/unit/wenkuSectionHeader.test.tsx', 'utf8').split('\n');
console.log(s.slice(300, 325).map((l, i) => `${301 + i}: ${l}`).join('\n'));
