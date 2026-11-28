// throwaway probe: recompute the counts the failing test asserts, straight from live Kotlin
import { readFileSync } from 'node:fs';

const KOTLIN_PATH = new URL('../../novel-reader/app/src/main/java/com/example/i18n/Strings.kt', import.meta.url);
const source = readFileSync(KOTLIN_PATH, 'utf8');

function parseKotlinDictionary(src) {
  const header = /private val EN: Map<String, String> = mapOf\(/.exec(src);
  if (!header) throw new Error('header not found');
  let i = header.index + header[0].length;
  let line = src.slice(0, i).split('\n').length;
  const length = src.length;
  const pairs = [];

  const skipTrivia = () => {
    for (;;) {
      const ch = src[i];
      if (ch === undefined) throw new Error('eof');
      if (ch === '\n') { line += 1; i += 1; continue; }
      if (ch === ' ' || ch === '\t' || ch === '\r') { i += 1; continue; }
      if (ch === '/' && src[i + 1] === '/') { const nl = src.indexOf('\n', i); i = nl < 0 ? length : nl; continue; }
      if (ch === '/' && src[i + 1] === '*') {
        const close = src.indexOf('*/', i + 2);
        line += src.slice(i, close).split('\n').length - 1;
        i = close + 2;
        continue;
      }
      return;
    }
  };

  const readStr = () => {
    if (src[i] !== '"') throw new Error(`expected quote at line ${line}`);
    i += 1;
    let out = '';
    for (;;) {
      const ch = src[i];
      if (ch === undefined) throw new Error('unterminated');
      if (ch === '\n') line += 1;
      if (ch === '"') { i += 1; return out; }
      if (ch === '$') throw new Error(`template at line ${line}`);
      if (ch === '\\') {
        const esc = src[i + 1] ?? '';
        i += 2;
        if (esc === 'n') out += '\n';
        else if (esc === 't') out += '\t';
        else if (esc === 'r') out += '\r';
        else if (esc === 'b') out += '\b';
        else if (esc === 'u') { out += String.fromCharCode(Number.parseInt(src.slice(i, i + 4), 16)); i += 4; }
        else if ('"\\\'$'.includes(esc)) out += esc;
        else throw new Error(`unknown escape \\${esc} at line ${line}`);
        continue;
      }
      out += ch;
      i += 1;
    }
  };

  for (;;) {
    skipTrivia();
    if (src[i] === ')') break;
    const startLine = line;
    const key = readStr();
    skipTrivia();
    if (!src.startsWith('to', i)) throw new Error(`expected to at line ${line}`);
    i += 2;
    skipTrivia();
    const value = readStr();
    pairs.push({ key, value, line: startLine });
    skipTrivia();
    if (src[i] === ',') { i += 1; continue; }
    if (src[i] === ')') break;
    throw new Error(`expected , or ) at line ${line}`);
  }
  return pairs;
}

const PAIRS = parseKotlinDictionary(source);
const last = new Map();
const seen = new Map();
let dupDifferentValue = 0;
for (const p of PAIRS) {
  if (last.has(p.key) && last.get(p.key) !== p.value) dupDifferentValue += 1;
  last.set(p.key, p.value);
  seen.set(p.key, (seen.get(p.key) ?? 0) + 1);
}
const singleLine = source.split('\n').filter((t) => t.includes('" to "')).length;

console.log('total lines in file:', source.split('\n').length);
console.log('SINGLE_LINE_PAIRS =', singleLine);
console.log('PAIRS.length      =', PAIRS.length);
console.log('KOTLIN_LAST.size  =', last.size);
console.log('PAIRS - LAST      =', PAIRS.length - last.size);
console.log('dup keys (count>1)=', [...seen.values()].filter((n) => n > 1).length);
console.log('dup keys w/ differing value =', dupDifferentValue);

// probe the exact entries asserted verbatim in the test
const probes = ['「还没有喜欢的漫画」', '永远相信美好的\n事情正在发生', '今日已阅读 ', '章节加载失败：', '原站偏好', '书库', '发现', '书架', '取消', '保存', '删除', '检查更新', '分享', '今日', '未提供'];
for (const k of probes) console.log('probe', JSON.stringify(k), '=>', JSON.stringify(last.get(k)));

// where do the last 20 entries live (to spot the 1.6.7 additions)?
const tail = PAIRS.slice(-25);
for (const p of tail) console.log('tail', p.line, JSON.stringify(p.key), '->', JSON.stringify(p.value).slice(0, 80));

// duplicate-line diff vs 2026-11-13 snapshot, to name the added entries
const snapshotPath = new URL('../tests/reference/android/app/src/main/java/com/example/i18n/Strings.kt', import.meta.url);
let snapPairs = [];
try {
  snapPairs = parseKotlinDictionary(readFileSync(snapshotPath, 'utf8'));
} catch (e) { console.log('snapshot parse failed:', e.message); }
if (snapPairs.length) {
  console.log('--- snapshot (2026-11-13) PAIRS.length =', snapPairs.length);
  const snapLast = new Map();
  for (const p of snapPairs) snapLast.set(p.key, p.value);
  const added = [...last.keys()].filter((k) => !snapLast.has(k));
  console.log('keys added vs snapshot =', added.length, added.map((k) => JSON.stringify(k)).join(', '));
  const removed = [...snapLast.keys()].filter((k) => !last.has(k));
  console.log('keys removed vs snapshot =', removed.length, removed.map((k) => JSON.stringify(k)).join(', '));
  const changed = [...last.entries()].filter(([k, v]) => snapLast.has(k) && snapLast.get(k) !== v);
  console.log('keys changed value =', changed.length, changed.map(([k]) => JSON.stringify(k)).join(', '));
  for (const [k, v] of changed) console.log('  changed', JSON.stringify(k), JSON.stringify(snapLast.get(k)), '->', JSON.stringify(v));
}
