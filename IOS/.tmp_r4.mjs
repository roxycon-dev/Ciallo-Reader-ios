import { readFileSync } from 'node:fs';
const s = readFileSync('src/core/parser/comicParser.ts', 'utf8');
const m = s.match(/export interface ComicImportDeps \{[\s\S]*?\n\}/);
console.log(m ? m[0] : 'not found');
