import { readFileSync } from 'node:fs';
const s = readFileSync('src/core/transfer/transferWire.ts', 'utf8').split('\n');
console.log('total', s.length);
console.log(s.slice(55, 130).map((l, i) => `${56 + i}: ${l}`).join('\n'));
