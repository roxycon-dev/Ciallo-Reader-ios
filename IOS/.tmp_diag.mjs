import { readFileSync } from 'node:fs';
const j = JSON.parse(readFileSync('.tmp/capture-screens-8-13.json', 'utf8'));
for (const r of j.results) {
  console.log(`${r.name}: ${r.missing ? 'MISSING ' + r.missing : 'ok'}`);
}
console.log('errors:', j.errors);
