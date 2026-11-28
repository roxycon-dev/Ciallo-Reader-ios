import { readFileSync } from 'node:fs';
const s = readFileSync('tests/unit/transferProtocol.test.ts', 'utf8').split('\n');
console.log(s.slice(155, 215).map((l, i) => `${156 + i}: ${l}`).join('\n'));
