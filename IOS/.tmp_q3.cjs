const fs=require("fs");
const j=JSON.parse(fs.readFileSync("tests/fixtures/parityLedger.json","utf8"));
console.log("counts decls/port/named/adapt/gap:",j.decls,j.port,j.named,j.adapt,j.gap);
const targets=["com/example/ui/comic/ComicReaderChrome.kt","com/example/ui/comic/ComicSceneFx.kt","com/example/ui/components/AppBottomTabBar.kt"];
for(const f of j.scan.filter(x=>targets.includes(x.rel))){
  console.log("=== "+f.rel+" lines="+f.lines+" nonBlank="+f.nonBlank);
  console.log("owners:",f.owners.join(", "));
  for(const d of f.decls){ console.log(`  L${d.line} ${d.kind} ${d.name} -> ${d.status}${d.ios?(" "+d.ios.file+":"+d.ios.line+" "+d.ios.symbol):""}${d.note?(" | "+d.note):""}`); }
}
