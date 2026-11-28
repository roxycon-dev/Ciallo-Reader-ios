import { readFileSync } from 'node:fs';
const s = readFileSync('src/core/parser/comicParser.ts', 'utf8').split('\n');
console.log(s.slice(250, 291).map((l, i) => `${251 + i}: ${l}`).join('\n'));
console.log('--- deps ---');
console.log(s.slice(60, 130).map((l, i) => `${61 + i}: ${l}`).join('\n'));
