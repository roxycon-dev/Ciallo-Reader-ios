import { readFileSync } from 'node:fs';
const s = readFileSync('tests/unit/platformWebMock.test.ts', 'utf8').split('\n');
console.log(s.slice(108, 155).map((l, i) => `${109 + i}: ${l}`).join('\n'));
