import { readFileSync } from 'node:fs';
const s = readFileSync('src/core/parser/comicParser.ts', 'utf8').split('\n');
console.log('total', s.length);
console.log(s.slice(195, 250).map((l, i) => `${196 + i}: ${l}`).join('\n'));
