const fs=require('fs');
const j=JSON.parse(fs.readFileSync('tests/fixtures/parityLedger.json','utf8'));
console.log('top keys:', Object.keys(j));
console.log('files',j.files,'decls',j.decls,'port',j.port,'gap',j.gap,'named',j.named,'adapt',j.adapt);
const targets=[
 'com/example/ui/wenku/WenkuMenuHost.kt',
 'com/example/ui/comic/ComicReaderSheets.kt',
 'eu/wewox/pagecurl/config/PageCurlConfig.kt',
 'eu/wewox/pagecurl/page/PageCurlState.kt',
 'eu/wewox/pagecurl/ExperimentalPageCurlApi.kt',
 'eu/wewox/pagecurl/page/DragCommonGesture.kt',
 'eu/wewox/pagecurl/page/DragGesture.kt',
 'eu/wewox/pagecurl/page/DragStartEnd.kt'];
for(const t of targets){
  const f=j.scan.find(s=>s.rel===t);
  if(!f){console.log('NOT IN SCAN:',t);continue;}
  console.log('===',t,'lines',f.lines,'decls',f.decls.length,'owners',JSON.stringify(f.owners));
  for(const d of f.decls) console.log('   ',d.status.padEnd(5), d.line, d.kind, d.name, d.ios?`-> ${d.ios.file}:${d.ios.line} (${d.ios.symbol})`:'');
}
