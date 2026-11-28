import { readFileSync, writeFileSync } from 'node:fs';
const f = 'src/platform/ios-native/index.ts';
let s = readFileSync(f, 'utf8');
const eol = s.includes('\r\n') ? '\r\n' : '\n';
if (s.includes("from './pdfRender'")) { console.log('already'); process.exit(0); }
let cursor = s.indexOf("';");
if (cursor === -1) throw new Error('no import');
cursor = s.indexOf(eol, cursor) + eol.length;
s = s.slice(0, cursor) + "import { NativePdfRender } from './pdfRender';" + eol + s.slice(cursor);
writeFileSync(f, s, 'utf8');
console.log('ios-native import added');
