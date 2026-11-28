import { readFileSync, writeFileSync } from 'node:fs';
const f = 'src/ui/components/wenku/ArchiveShelf.tsx';
let s = readFileSync(f, 'utf8');
const before = '                onOpen={() => openAt(activeIndex)}';
if (!s.includes(before)) throw new Error('caption onOpen anchor missing');
const after = [
  '                /*',
  '                 * 书讯行的「打开」= `ArchiveShelfCaption` 那一条可点行。',
  '                 * 它**不参与整卷飞行**：Kotlin 那边飞行入口是 `ArchiveShelf.kt:315-360` 的',
  '                 * `openBook`（由槽位的 tap 触发），书讯行是独立的 `onBookClick` 直通；',
  '                 * 从书讯行点开时封面并没有「正摆在架子上」的静止姿态，强行起飞反而会',
  '                 * 从错误的矩形起飞（第一帧就跳）。',
  '                 */',
  '                onOpen={() => openCaption(activeIndex)}',
].join('\n');
s = s.replace(before, after);
writeFileSync(f, s, 'utf8');
console.log('caption wired');
