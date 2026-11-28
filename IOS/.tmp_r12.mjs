import { readFileSync } from 'node:fs';
const s = readFileSync('tests/unit/transferProtocol.test.ts', 'utf8').split('\n');
console.log(s.slice(17, 34).map((l, i) => `${18 + i}: ${l}`).join('\n'));
