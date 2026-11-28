import { zipSync, strToU8 } from "fflate";
import { importDocx } from "./src/core/parser/docxParser.ts";
import { MemoryFileSystem } from "./src/platform/web-mock/memoryFileSystem.ts";

const doc = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:body>
<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>第一章 起</w:t></w:r></w:p>
<w:p><w:r><w:t>正文一</w:t></w:r></w:p>
<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>第二章 承</w:t></w:r></w:p>
<w:p><w:r><w:rPr><w:b/></w:rPr><w:t>加粗正文</w:t></w:r></w:p>
</w:body></w:document>`;
const bytes = zipSync({
  "word/document.xml": strToU8(doc),
  "word/styles.xml": strToU8(`<w:styles xmlns:w="x"><w:style w:styleId="Heading1"><w:name w:val="heading 1"/><w:rPr><w:b/></w:rPr></w:style></w:styles>`),
  "word/numbering.xml": strToU8(`<w:numbering xmlns:w="x"/>`),
});
const fs = new MemoryFileSystem();
const inserted: any[] = [];
const book = await importDocx(bytes, "x.docx", "x.docx", {
  fs, filesDir: "app",
  bookDao: {
    insertBook: async (b:any) => { inserted.push(b); return 1; },
    insertChapters: async (c:any) => { inserted.push(...c); },
    updateBook: async () => {},
    deleteBook: async () => {},
  },
});
console.log("TITLE:", book.title, "N:", book.totalChapters);
for (const c of inserted.filter(x=>x.chapterOrder!==undefined)) console.log(JSON.stringify({o:c.chapterOrder,t:c.title,c:c.content,f:c.formatting}));
