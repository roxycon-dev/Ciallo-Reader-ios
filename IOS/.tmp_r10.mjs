import { readFileSync } from 'node:fs';
const s = readFileSync('tests/unit/transferProtocol.test.ts', 'utf8').split('\n');
console.log(s.slice(0, 80).map((l, i) => `${1 + i}: ${l}`).join('\n'));
