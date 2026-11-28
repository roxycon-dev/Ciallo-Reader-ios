import { readFileSync, writeFileSync } from 'node:fs';
const f = 'src/ui/components/wenku/ArchiveShelf.tsx';
let s = readFileSync(f, 'utf8');
s = s.replace('const host = shelfRef.current?.querySelector<HTMLElement>(', 'const host = stageRef.current?.querySelector<HTMLElement>(');
writeFileSync(f, s, 'utf8');
console.log('fixed');
