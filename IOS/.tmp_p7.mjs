import { readFileSync, writeFileSync } from 'node:fs';
const f = 'src/core/parser/comicParser.ts';
let s = readFileSync(f, 'utf8');
const eol = s.includes('\r\n') ? '\r\n' : '\n';

const before = [
  '      if (rendered.length === 0) {',
  "        throw new Error('PDF 没有可渲染的页面');",
  '      }',
  '      return await finishComicImport(deps, comicDir, fileName, rendered, () => coverPath, (p) => {',
  '        coverPath = p;',
  '      });',
  '    }',
].join(eol);
if (!s.includes(before)) throw new Error('finish anchor missing');

/**
 * 两条分支（zip / pdf）的收尾完全一致：封面取第一页、写 book + chapters 行。
 * 不抽成共用函数是**刻意**的 —— zip 的 `parsed` 与 pdf 的 `rendered` 是两种来源，
 * 抽出来会把 `coverPath` 的副作用变成回调（可读性更差，且 Kotlin 原文也是两段平铺）。
 * 这里只把「页数组」统一成 `pages`，后面走同一段代码。
 */
const after = [
  '      if (rendered.length === 0) {',
  "        throw new Error('PDF 没有可渲染的页面');",
  '      }',
  '      pages = rendered;',
  '    } else {',
  '      /**',
  '       * Pages are written under comicDir with generated names (Android img_N.ext).',
  '       * `ComicParser.kt:72-95` 的 zip 分支：UTF-8 失败再试 GBK，文件名保持原始 entry 名',
  '       * 供自然序排序（`naturalOrderCompare`），落盘用生成的 `img_<extractIndex>.<ext>`。',
  '       */',
  '      pages = parseComicArchive(zipBytes, extension);',
  '      for (const page of pages) {',
  '        await deps.fs.writeFile(joinPath(comicDir, page.fileName), page.bytes);',
  '      }',
  '    }',
  '',
].join(eol);
s = s.replace(before, after);

// 后面的 zip 段替换为共用收尾
const oldZip = [
  '    // Pages are written under comicDir with generated names (Android img_N.ext)',
  '    const parsed = parseComicArchive(zipBytes, extension);',
  '    for (const page of parsed) {',
  '      await deps.fs.writeFile(joinPath(comicDir, page.fileName), page.bytes);',
  '    }',
  '',
  "    const coverDir = joinPath(deps.filesDir, 'comic_covers');",
  '    const cover = joinPath(coverDir, `cover_${randomId()}.jpg`);',
  '    coverPath = cover;',
  '    const first = parsed[0] as ComicPage;',
  '    await deps.fs.writeFile(cover, first.bytes);',
].join(eol);
if (!s.includes(oldZip)) throw new Error('old zip block missing');
const newZip = [
  "    const coverDir = joinPath(deps.filesDir, 'comic_covers');",
  '    const cover = joinPath(coverDir, `cover_${randomId()}.jpg`);',
  '    coverPath = cover;',
  '    const first = pages[0] as ComicPage;',
  '    await deps.fs.writeFile(cover, first.bytes);',
].join(eol);
s = s.replace(oldZip, newZip);

// parsed.length / parsed.map → pages
s = s.replace('      totalChapters: parsed.length,', '      totalChapters: pages.length,');
s = s.replace('    const chapters: Array<Omit<ChapterRow, \'id\'>> = parsed.map((page, i) => ({', "    const chapters: Array<Omit<ChapterRow, 'id'>> = pages.map((page, i) => ({");

// 声明 pages（let，两条分支各自赋值）
s = s.replace(
  '    if (!SUPPORTED_IMPORT_EXTENSIONS.has(extension)) {' + eol + "      throw new Error('请转换为CBZ、ZIP或PDF格式后导入。');" + eol + '    }' + eol,
  '    if (!SUPPORTED_IMPORT_EXTENSIONS.has(extension)) {' + eol + "      throw new Error('请转换为CBZ、ZIP或PDF格式后导入。');" + eol + '    }' + eol + eol +
  '    /** 两条分支（zip 解包 / pdf 栅格化）都归结成「一组已落盘的页」。 */' + eol +
  '    let pages: ComicPage[];' + eol,
);

writeFileSync(f, s, 'utf8');
console.log('shared tail wired');
