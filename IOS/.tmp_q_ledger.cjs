const fs=require("fs");
const j=JSON.parse(fs.readFileSync("tests/fixtures/parityLedger.json","utf8"));
const targets=["com/example/ui/comic/ComicReaderChrome.kt","com/example/ui/comic/ComicSceneFx.kt","com/example/ui/components/AppBottomTabBar.kt"];
console.log("top keys:",Object.keys(j));
console.log("files:",j.files.length);
const list=j.files.filter(f=>targets.includes(f.rel));
for(const f of list){
  console.log("=== "+f.rel+" lines="+f.lines);
  for(const d of f.decls){ console.log(`  L${d.line} ${d.kind} ${d.name} -> ${d.status}${d.ios?(" "+d.ios.file+":"+d.ios.line+" "+d.ios.symbol):""}`); }
}
