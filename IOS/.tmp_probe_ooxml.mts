import { parseHtmlDocument } from "./src/core/source/zlibrary/parser/htmlDocument.ts";
const d = parseHtmlDocument("<w:body><w:p><w:pPr><w:pStyle w:val=\"Heading1\"/></w:pPr><w:r><w:t>hi</w:t></w:r></w:p></w:body>");
const all = [] as any[];
const walk = (n:any)=>{ for(const c of n.childNodes){ if(c.tagName!==undefined){ all.push(c.tagName+" "+JSON.stringify(c.attributes)); walk(c);} } };
walk(d);
console.log(all.join("\n"));
