import { readFileSync } from 'node:fs';
const s = readFileSync('src/core/parser/comicParser.ts', 'utf8').split('\n');
console.log(s.slice(130, 175).map((l, i) => `${131 + i}: ${l}`).join('\n'));
