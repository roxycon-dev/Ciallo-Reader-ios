import { readFileSync } from 'node:fs';
const s = readFileSync('src/core/parser/comicParser.ts', 'utf8').split('\n');
console.log('total', s.length);
console.log(s.slice(228, 340).map((l, i) => `${229 + i}: ${l}`).join('\n'));
