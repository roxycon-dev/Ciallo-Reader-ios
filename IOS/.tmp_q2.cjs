const fs=require("fs");
const j=JSON.parse(fs.readFileSync("tests/fixtures/parityLedger.json","utf8"));
for (const k of Object.keys(j)) {
  const v=j[k];
  console.log(k, Array.isArray(v)?"array("+v.length+")":typeof v, Array.isArray(v)&&v.length?JSON.stringify(v[0]).slice(0,200):"");
}
