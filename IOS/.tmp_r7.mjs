import { readFileSync } from 'node:fs';
const s = readFileSync('src/platform/localBookImport.ts', 'utf8').split('\n');
console.log(s.slice(60, 110).map((l, i) => `${61 + i}: ${l}`).join('\n'));
