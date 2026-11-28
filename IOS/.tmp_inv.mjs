import { readFileSync, writeFileSync } from 'node:fs';
const f = 'docs/PARITY_EXCEPTIONS.md';
const lines = readFileSync(f, 'utf8').split('\n');
const out = [];
for (let i = 0; i < lines.length; i += 1) {
  const line = lines[i];
  // 只看 E 表行（以 | E 开头）
  if (/^\|\s*E\d+\s*\|/.test(line)) {
    const tail = line.slice(-60);
    const statusMatch = line.match(/\|\s*([^|]*?)\s*\|\s*$/);
    const status = statusMatch ? statusMatch[1] : '?';
    const id = line.match(/^\|\s*(E\d+)/)[1];
    if (!/已关闭|已确认|作废|已接入|已修正/.test(status)) {
      out.push(`${id}\t${status}`);
    }
  }
}
console.log(out.join('\n'));
console.log('---total non-closed:', out.length);
