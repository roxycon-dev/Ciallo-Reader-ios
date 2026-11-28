import { readFileSync, writeFileSync } from 'node:fs';
const f = 'src/core/parser/comicParser.ts';
let s = readFileSync(f, 'utf8');
const eol = s.includes('\r\n') ? '\r\n' : '\n';

// 1) 去掉 mkdirs（FileSystemApi 没有这个方法；writeFile 自理父目录）
s = s.replace('      await deps.fs.mkdirs(originalDir);' + eol, '');
s = rej(s);
function rej(text) {
  return text.replace(
    '      const originalDir = joinPath(comicDir, \'original\');' + eol,
    [
      '      /**',
      '       * `ComicParser.kt:47-49` 的 `original/` 目录。Kotlin 用 `mkdirs()` 显式建目录；',
      '       * `FileSystemApi` 没有 `mkdirs`（`writeFile` 自行创建父目录），所以这里不预建 ——',
      '       * 语义等价，且少一次 I/O（`mkdirs()` 在 Kotlin 里也只是 `check()` 一下返回值）。',
      '       */',
      '      const originalDir = joinPath(comicDir, \'original\');' + eol,
    ].join(''),
  );
}

// 2) PDF_RENDER_UNAVAILABLE 导入
s = s.replace(
  "import type { FileSystemApi, PdfRenderPort } from '@platform/interfaces';",
  "import type { FileSystemApi, PdfRenderPort } from '@platform/interfaces';" + eol +
  "import { PDF_RENDER_UNAVAILABLE } from '@platform/web/webPdfRender';",
);

// 3) ComicPage 补 entryName
s = s.replace(
  '        rendered.push({ fileName: name, bytes: page.jpeg });',
  '        // `entryName` = 生成名（PDF 没有原始 entry 路径；排序键取页号即 `page_N.jpg`）' + eol +
  '        rendered.push({ entryName: name, fileName: name, bytes: page.jpeg });',
);
writeFileSync(f, s, 'utf8');
console.log('fixed');
