import { readFileSync } from 'node:fs';
const s = readFileSync('tests/unit/deviceTransferPage.test.tsx', 'utf8').split('\n');
console.log(s.slice(46, 62).map((l, i) => `${47 + i}: ${l}`).join('\n'));
