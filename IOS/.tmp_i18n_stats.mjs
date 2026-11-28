import { readFileSync } from 'node:fs';
const KT = readFileSync('../novel-reader/app/src/main/java/com/example/i18n/Strings.kt', 'utf8');
// reuse test parser semantics quickly
function parseKotlin(source) {
  const header = /private val EN: Map<String, String> = mapOf\(/.exec(source);
  let i = header.index + header[0].length;
  const pairs = [];
  const skip = () => {
    for (;;) {
      const ch = source[i];
      if (ch === '\n' || ch === ' ' || ch === '\t' || ch === '\r') { i++; continue; }
      if (ch === '/' && source[i + 1] === '/') { const nl = source.indexOf('\n', i); i = nl < 0 ? source.length : nl; continue; }
      if (ch === '/' && source[i + 1] === '*') { const c = source.indexOf('*/', i + 2); i = c + 2; continue; }
      return;
    }
  };
  const readStr = () => {
    i++;
    let out = '';
    for (;;) {
      const ch = source[i];
      if (ch === '"') { i++; return out; }
      if (ch === '\\') { const e = source[i + 1]; i += 2;
        if (e === 'n') out += '\n'; else if (e === 't') out += '\t'; else if (e === 'r') out += '\r';
        else if (e === 'b') out += '\b';
        else if (e === 'u') { out += String.fromCharCode(parseInt(source.slice(i, i + 4), 16)); i += 4; }
        else out += e; continue; }
      out += ch; i++;
    }
  };
  for (;;) {
    skip();
    if (source[i] === ')') break;
    const key = readStr(); skip(); i += 2; skip();
    const value = readStr();
    pairs.push([key, value]);
    skip();
    if (source[i] === ',') { i++; continue; }
    if (source[i] === ')') break;
  }
  return pairs;
}
const P = parseKotlin(KT);
const seen = new Map();
for (const [k, v] of P) {
  if (!seen.has(k)) seen.set(k, [v]);
  else seen.get(k).push(v);
}
const dups = [...seen.entries()].filter(([, vs]) => vs.length > 1);
const diffVal = dups.filter(([, vs]) => new Set(vs).size > 1);
console.log('pairs', P.length, 'unique', seen.size, 'dupKeys', dups.length, 'diffValued', diffVal.length);
console.log('single-line `" to "` count', KT.split('\n').filter((l) => l.includes('" to "')).length);
