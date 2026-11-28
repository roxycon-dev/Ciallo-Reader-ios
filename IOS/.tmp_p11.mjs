import { readFileSync, writeFileSync } from 'node:fs';
const f = 'src/platform/web-mock/index.ts';
let s = readFileSync(f, 'utf8');
const eol = s.includes('\r\n') ? '\r\n' : '\n';

// 1) 把误插的那一行从 import 块里拿出来
s = s.replace("import { createWebPdfRenderPort } from '@platform/web/webPdfRender';" + eol, '');

// 2) 插到最后一个 import 语句之后
const lastImportIdx = s.lastIndexOf(eol + 'import ');
const lineEnd = s.indexOf(eol, lastImportIdx + 1);
// 找到该 import 语句的结尾（可能跨行），用 "from '...';" 判定
let cursor = s.indexOf("';", lastImportIdx);
if (cursor === -1) throw new Error('no import terminator');
cursor = s.indexOf(eol, cursor) + eol.length;
s = s.slice(0, cursor) + "import { createWebPdfRenderPort } from '@platform/web/webPdfRender';" + eol + s.slice(cursor);
writeFileSync(f, s, 'utf8');
console.log('web-mock import fixed');
