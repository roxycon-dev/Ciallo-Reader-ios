import { readFileSync } from 'node:fs';
const j = JSON.parse(readFileSync('.tmp/capture-all.json', 'utf8'));
for (const r of j.results) {
  const s = r.seeded ?? {};
  console.log(`${r.screen.padEnd(18)} imported=${s.imported} titles=${JSON.stringify(s.titles ?? [])}${s.reason ? ' reason=' + s.reason : ''}`);
}
