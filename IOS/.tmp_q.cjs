const fs=require("fs");
const j=JSON.parse(fs.readFileSync("tests/fixtures/parityLedger.json","utf8"));
for (const rel of ["com/example/ui/reader/ReaderSelection.kt","com/example/ui/shelf/ShelfMultiSelect.kt","com/example/ui/theme/AppInsets.kt"]) {
  const f=j.scan.find(s=>s.rel===rel);
  if(!f){console.log("MISSING",rel);continue;}
  console.log("=== "+rel+" lines="+f.lines+" owners="+f.owners.join(" , "));
  for(const d of f.decls) console.log(`  L${d.line} ${d.name} [${d.kind}] => ${d.status} ${d.ios?d.ios.file+":"+d.ios.line:""}`);
}
