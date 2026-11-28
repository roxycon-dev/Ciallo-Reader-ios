import { readFileSync, writeFileSync } from 'node:fs';
const f = 'src/platform/index.ts';
let s = readFileSync(f, 'utf8');
const eol = s.includes('\r\n') ? '\r\n' : '\n';
// 删掉第一个 import 块里被我误加的 PdfRenderPort（export type 块里那份是给消费者的，保留）
const before = '  TtsEngine,' + eol + '  PdfRenderPort,' + eol + "} from '@platform/interfaces';" + eol + "import { createIosNativePlatform }";
if (!s.includes(before)) throw new Error('dup anchor missing');
s = s.replace(before, '  PdfRenderPort,' + eol + '  TtsEngine,' + eol + "} from '@platform/interfaces';" + eol + "import { createIosNativePlatform }");
writeFileSync(f, s, 'utf8');
console.log('dedup done');
