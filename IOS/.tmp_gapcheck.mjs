import { readFileSync } from 'node:fs';
const j = JSON.parse(readFileSync('tests/fixtures/parityLedger.json','utf8'));
const want = new Set(['com/example/ui/wenku/ArchiveShelf.kt','com/example/ui/wenku/ShelfCoverArt.kt','com/example/ui/ReaderScreen.kt','com/example/ui/pageturn/PageScrubber.kt']);
for (const f of j.scan) {
  if (!want.has(f.rel)) continue;
  const g = f.decls.filter(d=>d.status==='gap'||d.status==='named');
  console.log('==',f.rel,'total',f.decls.length,'gaps',g.length);
  for (const d of g) console.log('  ',d.status.padEnd(6),d.kind.padEnd(6),String(d.line).padStart(5),d.name);
}
