import { readFileSync, writeFileSync } from 'node:fs';

/** 在两个平台接口里补 pdfRender 字段（紧跟在 appInfo 之后）。 */
function patch(file, ifaceName) {
  let s = readFileSync(file, 'utf8');
  const eol = s.includes('\r\n') ? '\r\n' : '\n';
  const start = s.indexOf(`export interface ${ifaceName} {`);
  if (start === -1) throw new Error(`${ifaceName} not found in ${file}`);
  const end = s.indexOf('}', start);
  const body = s.slice(start, end);
  if (body.includes('pdfRender')) return `${file} already`;
  const m = body.match(/^([ \t]*)appInfo: [^\n]+$/m);
  if (!m) throw new Error('appInfo line missing');
  const indent = m[1];
  const addition = [
    m[0],
    `${indent}/** PDF 逐页栅格化（\`comicParser\` 的 \`deps.pdf\`）。 */`,
    `${indent}pdfRender: PdfRenderPort;`,
  ].join(eol);
  s = s.slice(0, start) + body.replace(m[0], addition) + s.slice(end);
  // 类型导入
  if (!s.includes('PdfRenderPort,')) {
    s = s.replace(
      /^(import type \{$)/m,
      `$1${eol}  PdfRenderPort,`,
    );
  }
  writeFileSync(file, s, 'utf8');
  return `${file} patched`;
}

console.log(patch('src/platform/ios-native/index.ts', 'IosNativePlatform'));
console.log(patch('src/platform/web-mock/index.ts', 'WebMockPlatform'));

// platform/index.ts：PdfRenderPort 的导入（在 export type {...} 里我已加，但 interface 用的是本地类型名）
let idx = readFileSync('src/platform/index.ts', 'utf8');
const eol2 = idx.includes('\r\n') ? '\r\n' : '\n';
if (!idx.includes('PdfRenderPort') || !idx.match(/import type \{[^}]*PdfRenderPort/)) {
  idx = idx.replace(
    /^(import type \{[\s\S]*?)\} from '@platform\/interfaces';/m,
    `$1  PdfRenderPort,${eol2}} from '@platform/interfaces';`,
  );
}
writeFileSync('src/platform/index.ts', idx, 'utf8');
console.log('index.ts import ensured');
