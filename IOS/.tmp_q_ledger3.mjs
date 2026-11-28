import { readFileSync } from 'node:fs';
const j = JSON.parse(readFileSync('tests/fixtures/parityLedger.json', 'utf8'));
for (const k of Object.keys(j)) console.log(k, typeof j[k], Array.isArray(j[k]) ? 'array:' + j[k].length : (typeof j[k] === 'object' && j[k] !== null ? 'keys:' + Object.keys(j[k]).slice(0, 8).join(',') : String(j[k])));
console.log('--- first file entry ---');
const first = Array.isArray(j.files) ? j.files[0] : Object.values(j.files)[0];
console.log(JSON.stringify(first).slice(0, 600));
