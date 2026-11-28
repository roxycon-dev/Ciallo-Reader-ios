import { readFileSync } from 'node:fs';
const f = 'src/core/wenku/volumeRender.ts';
const s = readFileSync(f, 'utf8');
const m = s.match(/export interface VolumeDrawPlan \{[\s\S]*?\n\}/);
console.log(m ? m[0] : 'not found');
const q = s.match(/export interface Quad \{[\s\S]*?\n\}/);
console.log(q ? q[0] : 'no quad');
