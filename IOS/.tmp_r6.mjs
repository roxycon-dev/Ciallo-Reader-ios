import { readFileSync } from 'node:fs';
console.log('--- jsDefinitionLease ---');
const a = readFileSync('tests/unit/jsDefinitionLease.test.ts', 'utf8').split('\n');
console.log(a.slice(0, 30).map((l, i) => `${i + 1}: ${l}`).join('\n'));
console.log('--- mangaTranslationGates 105-125 ---');
const b = readFileSync('tests/unit/mangaTranslationGates.test.ts', 'utf8').split('\n');
console.log(b.slice(100, 130).map((l, i) => `${101 + i}: ${l}`).join('\n'));
