const fs=require('fs');
const j=JSON.parse(fs.readFileSync('tests/fixtures/parityLedger.json','utf8'));
const want=new Set(['rememberReaderScrollTopVisible','ReaderScrollProgressEffect','CardDentApi33','CardDataLine','DiscoverEngine','DiscoverScreen','ComicJumpState','MainActivity']);
for(const f of j.scan){for(const d of f.decls){if(want.has(d.name))console.log(f.rel+' :: '+d.name+' :: '+d.status+' :: '+JSON.stringify(d.ios));}}
