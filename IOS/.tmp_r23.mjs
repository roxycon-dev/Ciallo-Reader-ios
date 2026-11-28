import { readFileSync } from 'node:fs';
const s = readFileSync('scripts/capture-all.mjs', 'utf8');
console.log(s.split('\n').slice(0, 60).map((l,i)=>`${i+1}: ${l}`).join('\n'));
