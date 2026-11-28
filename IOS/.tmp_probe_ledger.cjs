const fs=require('fs');
const l=JSON.parse(fs.readFileSync('tests/fixtures/parityLedger.json','utf8'));
for(const f of l.scan){
  if(/NovelInlineImages|ReadingGlass|TouchZoneGestures/.test(f.rel)){
    console.log('==',f.rel,'lines',f.lines,'decls',f.decls.length, 'owners', JSON.stringify(f.owners));
    for(const d of f.decls) console.log('  ', d.line, d.kind, d.name, '->', d.status, d.ios ? (d.ios.file+':'+d.ios.line+' '+d.ios.symbol) : '', d.note||'');
  }
}
console.log('counts', l.port, l.named, l.adapt, l.gap, l.decls, l.files);
