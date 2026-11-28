import { parseHtmlDocument, getAllElements } from "./src/core/source/zlibrary/parser/htmlDocument.ts";
const p = (x:string) => { const d = parseHtmlDocument(x); console.log("IN :", x.trim()); console.log("OUT:", getAllElements(d).map(e=>e.tagName + (Object.keys(e.attributes).length?"["+JSON.stringify(e.attributes)+"]":"")).join(" | ")); };
p(`<styles><style styleId="Heading1"><name val="heading 1"/><rPr><b/></rPr></style></styles>`);
p(`<document><body><p><r><t>hi</t></r></p></body></document>`);
p(`<body><p><r><t>hi</t></r></p></body>`);
p(`<p><pPr><pStyle val="Heading1"/></pPr><r><t>x</t></r></p>`);
