import { readFileSync, writeFileSync } from 'node:fs';
const f = 'src/ui/components/wenku/ArchiveShelf.tsx';
let s = readFileSync(f, 'utf8');
const eol = s.includes('\r\n') ? '\r\n' : '\n';

// (a) 订阅 bridge：飞行的 bookId + 进度
const anchor = '  /* ── L1240-1337：本帧可见槽位（core 负责几何/剔除/让位） ── */';
if (!s.includes(anchor)) throw new Error('slots comment anchor missing');
const sub = [
  '  /**',
  '   * 覆盖层正在飞的那本书（Kotlin `WenkuVolumeFlightBridge.request?.bookId`）。',
  '   *',
  '   * `hideFlying` + `flyingBookId` 让 `layoutVisibleSlots` 把这一本标成 `hidden` ——',
  '   * 也就是「书架这一帧不再画它」。`HANDOFF_P = 0f` 的意义就在这里：',
  '   * `p = 0` 那一帧覆盖层画的和书架上一帧逐像素相同，所以让位本身看不出来。',
  '   */',
  '  const [flying, setFlying] = useState<{ bookId: number | null; progress: number }>({',
  '    bookId: null,',
  '    progress: 0,',
  '  });',
  '  useEffect(',
  '    () =>',
  '      wenkuVolumeFlightBridge.subscribe(() => {',
  '        const request = wenkuVolumeFlightBridge.request;',
  '        setFlying({',
  '          bookId: request === null ? null : request.bookId,',
  '          progress: wenkuVolumeFlightBridge.progress,',
  '        });',
  '      }),',
  '    [],',
  '  );',
  '',
  anchor,
].join(eol);
s = s.replace(anchor, sub);

// (b) flyingBookId 改成真实值
s = s.replace(
  [
    '        flyingBookId: null,',
    '        flyingProgress: 0,',
  ].join(eol),
  [
    '        flyingBookId: flying.bookId,',
    '        flyingProgress: flying.progress,',
  ].join(eol),
);
s = s.replace(
  '  }, [metrics, focus, reveal, books, reduceMotion]);',
  '  }, [metrics, focus, reveal, books, reduceMotion, flying]);',
);
writeFileSync(f, s, 'utf8');
console.log('flying wired');
