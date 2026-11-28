import { readFileSync } from "node:fs";
const s = readFileSync("src/core/wenku/parityNames.ts", "utf8");
let i = 0, inC = false, line = 1, inLineComment = false, inStr = null;
const bt = [];
while (i < s.length) {
  const c = s[i], n = s[i+1];
  if (c === "\n") { line++; inLineComment = false; i++; continue; }
  if (inC) { if (c === "*" && n === "/") { inC = false; i += 2; continue; } i++; continue; }
  if (inLineComment) { i++; continue; }
  if (inStr) {
    if (c === "\\") { i += 2; continue; }
    if (c === inStr) { inStr = null; i++; continue; }
    if (c === "`") bt.push([line, "template-char"]);
    i++; continue;
  }
  if (c === "/" && n === "*") { inC = true; i += 2; continue; }
  if (c === "/" && n === "/") { inLineComment = true; i += 2; continue; }
  if (c === "\"" || c === "'" || c === "`") { inStr = c; i++; continue; }
  i++;
}
console.log("end inStr=", inStr, "inComment=", inC);
