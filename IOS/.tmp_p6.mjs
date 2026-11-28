import { readFileSync, writeFileSync } from 'node:fs';
const f = 'src/core/parser/comicParser.ts';
let s = readFileSync(f, 'utf8');
const eol = s.includes('\r\n') ? '\r\n' : '\n';

// 替换 parseComicArchive 里的 pdf 早退 —— 保持纯函数语义（PDF 走 importComic 的异步分支）
const oldThrow = [
  "  if (extension === 'pdf') {",
  '    // Android PdfRenderer path — not portable without pdf.js',
  "    throw new Error('PDF 导入依赖 Android PdfRenderer，当前移植版暂不支持；请转换为 CBZ/ZIP');",
  '  }',
].join(eol);
if (!s.includes(oldThrow)) throw new Error('parseComicArchive pdf branch missing');
const newThrow = [
  "  if (extension === 'pdf') {",
  '    //',
  '    // PDF **不**走这条纯函数路径：`PdfRenderer` 是异步逐页栅格化 + 落盘，',
  '    // 由 `importComic` 的 pdf 分支（下方）承担。`parseComicArchive` 只做 zip 解包，',
  '    // 拿不到端口也拿不到文件系统，所以这里显式拒绝而不是返回空数组。',
  '    //',
  '    // 调用方只有 `importComic` 一处，它已经在 `extension === \'pdf\'` 时提前分岔，',
  '    // 所以这条早退只是防御性的（单测会直接调这里，必须可判定）。',
  '    //',
  "    throw new Error('PDF 页面请通过 importComic 的 PdfRenderPort 分支导入');",
  '  }',
].join(eol);
s = s.replace(oldThrow, newThrow);

// importComic 里插入 pdf 分支
const anchor = [
  '    // Pages are written under comicDir with generated names (Android img_N.ext)',
  '    const parsed = parseComicArchive(zipBytes, extension);',
].join(eol);
if (!s.includes(anchor)) throw new Error('importComic parsed anchor missing');

const pdfBranch = [
  '    /**',
  '     * `ComicParser.kt:52-70` 的 PDF 分支。与 zip 分支的差别只在「页」怎么来：',
  '     * zip 是纯解包（同步、无端口），PDF 是逐页栅格化（异步、走 `PdfRenderPort`）。',
  '     *',
  '     * ```kotlin',
  '     * val original = File(comicDir, "original/${File(fileName).name.replace(Regex("[\\\\\\\\/:*?\\"<>|]"), "_")}")',
  '     * check(original.parentFile!!.mkdirs()) { "无法保存漫画源文件" }',
  '     * … 64 KiB 循环拷贝，每块 check(comicDir.usableSpace >= count + 16L*1024*1024) { tr("存储空间不足") } …',
  '     * val descriptor = context.contentResolver.openFileDescriptor(…) ?: error("无法打开PDF文件")',
  '     * PdfRenderer(pfd).use { renderer ->',
  '     *     require(renderer.pageCount <= 10_000) { tr("PDF页数超过安全上限") }',
  '     *     for (i in 0 until renderer.pageCount) {',
  '     *         renderer.openPage(i).use { page ->',
  '     *             val scale = minOf(1080f / page.width, 1920f / page.height, 2f)',
  '     *             … bitmap.eraseColor(WHITE); page.render(bitmap, null, null, RENDER_MODE_FOR_DISPLAY)',
  '     *             File(comicDir, "page_$i.jpg") … bitmap.compress(JPEG, 85, out)',
  '     *             require(comicDir.usableSpace >= 16L*1024*1024) { tr("存储空间不足") }',
  '     *             pages.add("page_$i.jpg" to file)',
  '     *         }',
  '     *     }',
  '     * }',
  '     * ```',
  '     *',
  '     * 三处必须保留：① 原始文件与解出的页**同存**（分享 PDF 时要保住原始字节）；',
  '     * ② 页数上限 10 000；③ 每页落盘前查 16 MiB 余量。',
  '     */',
  "    if (extension === 'pdf') {",
  "      const sanitized = fileName.replace(/[\\\\/:*?\"<>|]/g, '_');",
  "      const originalDir = joinPath(comicDir, 'original');",
  '      await deps.fs.mkdirs(originalDir);',
  '      const originalPath = joinPath(originalDir, sanitized);',
  '      await deps.fs.writeFile(originalPath, zipBytes);',
  '      const port = deps.pdf;',
  '      if (port === undefined) {',
  '        throw new Error(PDF_RENDER_UNAVAILABLE);',
  '      }',
  '      const rendered: ComicPage[] = [];',
  '      for await (const page of port.renderPages({ path: originalPath })) {',
  '        const name = `page_${String(page.index)}.jpg`;',
  "        await deps.fs.writeFile(joinPath(comicDir, name), page.jpeg);",
  '        rendered.push({ fileName: name, bytes: page.jpeg });',
  '      }',
  '      if (rendered.length === 0) {',
  "        throw new Error('PDF 没有可渲染的页面');",
  '      }',
  '      return await finishComicImport(deps, comicDir, fileName, rendered, () => coverPath, (p) => {',
  '        coverPath = p;',
  '      });',
  '    }',
  '',
  anchor,
].join(eol);
s = s.replace(anchor, pdfBranch);
writeFileSync(f, s, 'utf8');
console.log('pdf branch inserted');
