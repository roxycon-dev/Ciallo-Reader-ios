import { readFileSync } from 'node:fs';

const KT = readFileSync(
  '../novel-reader/app/src/main/java/com/example/i18n/Strings.kt',
  'utf8',
);

function parseKotlin(source) {
  const header = /private val EN: Map<String, String> = mapOf\(/.exec(source);
  if (!header) throw new Error('no header');
  let i = header.index + header[0].length;
  let line = source.slice(0, i).split('\n').length;
  const pairs = [];
  const skip = () => {
    for (;;) {
      const ch = source[i];
      if (ch === undefined) throw new Error('eof');
      if (ch === '\n') { line++; i++; continue; }
      if (ch === ' ' || ch === '\t' || ch === '\r') { i++; continue; }
      if (ch === '/' && source[i + 1] === '/') { const nl = source.indexOf('\n', i); i = nl < 0 ? source.length : nl; continue; }
      if (ch === '/' && source[i + 1] === '*') { const c = source.indexOf('*/', i + 2); line += source.slice(i, c).split('\n').length - 1; i = c + 2; continue; }
      return;
    }
  };
  const readStr = () => {
    if (source[i] !== '"') throw new Error('expected quote at ' + line);
    i++;
    let out = '';
    for (;;) {
      const ch = source[i];
      if (ch === undefined) throw new Error('unterminated');
      if (ch === '\n') line++;
      if (ch === '"') { i++; return out; }
      if (ch === '$') throw new Error('template at ' + line);
      if (ch === '\\') {
        const e = source[i + 1] ?? '';
        i += 2;
        if (e === 'n') out += '\n';
        else if (e === 't') out += '\t';
        else if (e === 'r') out += '\r';
        else if (e === 'b') out += '\b';
        else if (e === 'u') { out += String.fromCharCode(parseInt(source.slice(i, i + 4), 16)); i += 4; }
        else out += e;
        continue;
      }
      out += ch; i++;
    }
  };
  for (;;) {
    skip();
    if (source[i] === ')') break;
    const startLine = line;
    const key = readStr();
    skip();
    if (!source.startsWith('to', i)) throw new Error('expected to ' + line);
    i += 2;
    skip();
    const value = readStr();
    pairs.push({ key, value, line: startLine });
    skip();
    if (source[i] === ',') { i++; continue; }
    if (source[i] === ')') break;
    throw new Error('expected , or ) ' + line);
  }
  return pairs;
}

const KT_PAIRS = parseKotlin(KT);

const TS = readFileSync('src/core/i18n/strings.ts', 'utf8');
const body = TS.slice(TS.indexOf('export const EN_PAIRS'), TS.indexOf('/** 英文词表'));
const TS_PAIRS = [];
for (const raw of body.split('\n')) {
  const t = raw.trim();
  if (!t.startsWith('[')) continue;
  const json = t.replace(/,$/, '');
  TS_PAIRS.push(JSON.parse(json));
}

console.log('kotlin pairs', KT_PAIRS.length, 'ts pairs', TS_PAIRS.length);

// Sequence diff (LCS) to locate insertions/deletions.

const A = KT_PAIRS.map((p) => [p.key, p.value]);
const B = TS_PAIRS;
const n = A.length, m = B.length;
const keyA = A.map((p) => JSON.stringify(p));
const keyB = B.map((p) => JSON.stringify(p));
// simple DP LCS (2692x2695 ~ 7.2M cells) fine.
const dp = new Uint16Array((n + 1) * (m + 1));
for (let x = n - 1; x >= 0; x--) {
  for (let y = m - 1; y >= 0; y--) {
    dp[x * (m + 1) + y] = keyA[x] === keyB[y]
      ? dp[(x + 1) * (m + 1) + (y + 1)] + 1
      : Math.max(dp[(x + 1) * (m + 1) + y], dp[x * (m + 1) + (y + 1)]);
  }
}
let x = 0, y = 0;
const edits = [];
while (x < n && y < m) {
  if (keyA[x] === keyB[y]) { x++; y++; continue; }
  const down = dp[(x + 1) * (m + 1) + y];
  const right = dp[x * (m + 1) + (y + 1)];
  if (down >= right) { edits.push({ type: 'kotlin-only', ktIndex: x, ktLine: KT_PAIRS[x].line, key: A[x][0], value: A[x][1] }); x++; }
  else { edits.push({ type: 'ts-only', tsIndex: y, key: B[y][0], value: B[y][1], ktContext: x < n ? KT_PAIRS[x].line : null }); y++; }
}
while (x < n) { edits.push({ type: 'kotlin-only', ktIndex: x, ktLine: KT_PAIRS[x].line, key: A[x][0], value: A[x][1] }); x++; }
while (y < m) { edits.push({ type: 'ts-only', tsIndex: y, key: B[y][0], value: B[y][1] }); y++; }

console.log('edits', edits.length);
for (const e of edits) console.log(JSON.stringify(e));
