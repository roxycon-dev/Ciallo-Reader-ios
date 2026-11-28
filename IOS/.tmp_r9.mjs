import { readFileSync } from 'node:fs';
const s = readFileSync('src/core/transfer/transferSession.ts', 'utf8').split('\n');
console.log('total', s.length);
console.log(s.slice(130, 200).map((l, i) => `${131 + i}: ${l}`).join('\n'));
