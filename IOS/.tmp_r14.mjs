import { readFileSync } from 'node:fs';
const s = readFileSync('src/styles/wenku.css', 'utf8');
console.log('has CRLF:', s.includes('\r\n'));
const i = s.indexOf('@media (prefers-reduced-motion: reduce) {');
console.log('first @media at', i);
console.log(JSON.stringify(s.slice(i, i + 200)));
// 找包含 wenku-section-header--reveal 的那个块
const j = s.indexOf('.wenku-section-header--reveal', s.indexOf('@media (prefers-reduced-motion: reduce) {'));
console.log('reveal block idx', j);
console.log(JSON.stringify(s.slice(j - 160, j + 120)));
