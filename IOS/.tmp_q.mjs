import fs from "node:fs";
const j = JSON.parse(fs.readFileSync("tests/fixtures/parityLedger.json","utf8"));
for (const k of Object.keys(j)) {
  const v=j[k];
  console.log(k, typeof v, Array.isArray(v)?"array":(typeof v==="object"?Object.keys(v).slice(0,8):v));
}
