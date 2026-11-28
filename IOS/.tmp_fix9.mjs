import { readFileSync, writeFileSync } from 'node:fs';
const f = 'src/ui/components/wenku/ArchiveShelf.tsx';
let s = readFileSync(f, 'utf8');
const m = s.match(/^[ \t]*onOpen=\{\(\) => openAt\(activeIndex\)\}$/m);
if (!m) throw new Error('caption onOpen regex miss');
const indent = m[0].match(/^[ \t]*/)[0];
const after = [
  indent + '/*',
  indent + ' * 书讯行的「打开」= `ArchiveShelfCaption` 那一条可点行。',
  indent + ' * 它**不参与整卷飞行**：Kotlin 那边飞行入口是 `ArchiveShelf.kt:315-360` 的',
  indent + ' * `openBook`（由槽位 tap 触发），`launchVolume` 用的是「书架上的静止姿态」；',
  indent + ' * 从书讯行点开时并没有那条静止姿态可用，强行起飞会从错误矩形起飞（第一帧就跳）。',
  indent + ' */',
  indent + 'onOpen={() => openCaption(activeIndex)}',
].join('\n');
s = s.replace(m[0], after);
writeFileSync(f, s, 'utf8');
console.log('caption wired');
