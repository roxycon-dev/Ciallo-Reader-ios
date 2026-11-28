import { readFileSync } from 'node:fs';
const j = JSON.parse(readFileSync('tests/fixtures/parityLedger.json', 'utf8'));
const want = process.argv.slice(2);
console.log(`totals: ${JSON.stringify({ files: j.files, decls: j.decls, port: j.port, named: j.named, adapt: j.adapt, gap: j.gap })}`);
for (const f of j.scan) {
  if (!want.some((w) => f.rel.includes(w))) continue;
  console.log(`\n== ${f.rel} lines=${f.lines} owners=${f.owners.join(', ')}`);
  for (const d of f.decls) {
    console.log(`  ${String(d.line).padStart(4)} ${d.kind.padEnd(4)} ${d.status.padEnd(6)} ${d.name}${d.ios ? ` -> ${d.ios.file}:${d.ios.line}` : ''}`);
  }
}
