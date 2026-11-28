import { readFileSync } from 'node:fs';
const s = readFileSync('src/core/wenku/motion.ts', 'utf8');
const m = s.match(/export function wenkuMorphChars[\s\S]*?\n\}/);
console.log(m ? m[0] : 'not found');
