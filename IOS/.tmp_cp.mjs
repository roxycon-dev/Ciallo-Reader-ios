import { readFileSync, writeFileSync } from 'node:fs';
const f = 'src/core/parser/comicParser.ts';
let s = readFileSync(f, 'utf8');
const eol = s.includes('\r\n') ? '\r\n' : '\n';
const before = '      const sanitized = fileName.replace(/[\\\\/:*?"<>|]/g, \'_\');' + eol +
  '      /**       * `ComicParser.kt:47-49` 的 `original/` 目录。Kotlin 用 `mkdirs()` 显式建目录；       * `FileSystemApi` 没有 `mkdirs`（`writeFile` 自行创建父目录），所以这里不预建 ——       * 语义等价，且少一次 I/O（`mkdirs()` 在 Kotlin 里也只是 `check()` 一下返回值）。       */      const originalDir = joinPath(comicDir, \'original\');';
if (!s.includes(before)) throw new Error('polluted block anchor missing');
const after = [
  "      const sanitized = fileName.replace(/[\\\\/:*?\"<>|]/g, '_');",
  '      /**',
  '       * `ComicParser.kt:47-49` 的 `original/` 目录。Kotlin 用 `mkdirs()` 显式建目录；',
  '       * `FileSystemApi` 没有 `mkdirs`（`writeFile` 自行创建父目录），所以这里不预建 ——',
  '       * 语义等价，且少一次 I/O（`mkdirs()` 在 Kotlin 里也只是 `check()` 一下返回值）。',
  '       */',
  "      const originalDir = joinPath(comicDir, 'original');",
].join(eol);
writeFileSync(f, s.replace(before, after), 'utf8');
console.log('unpolluted');
