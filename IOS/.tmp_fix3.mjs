import { readFileSync, writeFileSync } from 'node:fs';
const f = 'src/ui/components/wenku/ArchiveShelf.tsx';
let s = readFileSync(f, 'utf8');
const eol = s.includes('\r\n') ? '\r\n' : '\n';

const before = [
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
if (!s.includes(before)) throw new Error('begin anchor missing');

const after = [
  '      const art = arts[index];',
  '      if (art !== undefined) {',
  '        /*',
  '         * `restOx` / `restOy` 是「书左上后角在 root 坐标系里的静止位置」。',
  '         * Kotlin 由 `onGloballyPositioned { boundsInRoot() }` 记在 `ShelfVolumeRegistry` 里；',
  '         * Web 侧直接从书架槽位的 DOM 读 —— 两者都是**布局期**的真实几何，不是估算。',
  '         * 槽位节点由 `data-book-index` 定位（与 `data-testid="wenku-shelf-slot"` 同源）。',
  '         */',
  '        const host = shelfRef.current?.querySelector<HTMLElement>(',
  '          `[data-testid="wenku-shelf-slot"][data-book-index="${String(index)}"]`,',
  '        );',
  '        const rect = host?.getBoundingClientRect();',
  '        wenkuVolumeFlightBridge.begin({',
  '          bookKey: String(index),',
  '          bookId: book.id,',
  '          art,',
  '          restOx: rect?.left ?? 0,',
  '          restOy: rect?.top ?? 0,',
  '          onArrive: () => {',
  '            onOpen?.(book, index);',
  '            onBookClick?.(book);',
  '          },',
  '        });',
  '      } else {',
  '        // 没有绘制素材（`art` 缺失）时不起飞，直接进阅读器 —— 与 `volumeFlightBegin` 的 started=false 同语义',
  '        onOpen?.(book, index);',
  '        onBookClick?.(book);',
  '      }',
].join(eol);
s = s.replace(before, after);
s = s.replace(
  "    [books, onOpen, onBookClick, scopeKey, arts, slots],",
  "    [books, onOpen, onBookClick, scopeKey, arts],",
);
writeFileSync(f, s, 'utf8');
console.log('patched');
