const fs=require('fs');
const j=JSON.parse(fs.readFileSync('tests/fixtures/parityLedger.json','utf8'));
console.log('files',j.files,'lines',j.lines,'nonBlank',j.nonBlank,'decls',j.decls,'port',j.port,'named',j.named,'adapt',j.adapt,'gap',j.gap);
const gaps=[];for(const f of j.scan){for(const d of f.decls){if(d.status==='gap')gaps.push(f.rel+'::'+d.name+':'+d.line);}}
console.log('gapEntries',gaps.length);console.log(gaps.join('\n'));
