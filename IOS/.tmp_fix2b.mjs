import { readFileSync, writeFileSync } from 'node:fs';
const f = 'src/ui/components/wenku/ArchiveShelf.tsx';
let s = readFileSync(f, 'utf8');
const eol = s.includes('\r\n') ? '\r\n' : '\n';

// 1) import bridge：插在第一个 '@ui/' import 行之前（与其它本地组件 import 同段）
const firstUiImport = s.indexOf("from '@ui/");
if (firstUiImport === -1) throw new Error('no @ui import');
const lineStart = s.lastIndexOf('\n', firstUiImport) + 1;
s = s.slice(0, lineStart) + "import { wenkuVolumeFlightBridge } from './WenkuVolumeFlightBridge';" + eol + s.slice(lineStart);

// 2) openAt 里起飞
const before = [
  '      hapticTick();',
  '      ArchiveShelfMemory.remember(scopeKey, book.id);',
  '      onOpen?.(book, index);',
  '      onBookClick?.(book);',
].join(eol);
if (!s.includes(before)) throw new Error('openAt anchor missing');
const after = [
  '      hapticTick();',
  '      ArchiveShelfMemory.remember(scopeKey, book.id);',
  '      /*',
  '       * `ArchiveShelf.kt:310-350` —— 点下去的那一刻，书架把这本书的**绘制素材 + 静止姿态**',
  '       * 交给根覆盖层（`WenkuVolumeFlightOverlay`），覆盖层从 `p = 0`（与书架静止帧逐参数相同）',
  '       * 一路画到 `p = 1`（封面铺满整屏）。`HANDOFF_P = 0f` 让书架在**同一帧**就不画这本',
  '       * （`slot.hidden`），所以交接处两边画的是同一套参数、同一份素材，没有重影。',
  '       *',
  '       * `onArrive` 是 `ARRIVE_P = .78`（`WenkuVolumeFlight.kt:242`）时切路由的钩子 ——',
  '       * 不是点击那一刻就切：先让封面铺满，再由阅读器接管。减少动效时覆盖层立刻调用它。',
  '       */',
  '      wenkuVolumeFlightBridge.begin({',
  '        bookKey: String(index),',
  '        bookId: book.id,',
  '        art: arts[index] ?? arts[0],',
  '        restOx: slots[index]?.x ?? 0,',
  '        restOy: slots[index]?.y ?? 0,',
  '        onArrive: () => {',
  '          onOpen?.(book, index);',
  '          onBookClick?.(book);',
  '        },',
  '      });',
].join(eol);
s = s.replace(before, after);

s = s.replace(
  "    [books, onOpen, onBookClick, scopeKey],",
  "    [books, onOpen, onBookClick, scopeKey, arts, slots],",
);
writeFileSync(f, s, 'utf8');
console.log('ArchiveShelf wired');
