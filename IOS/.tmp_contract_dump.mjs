import fs from "node:fs";
import path from "node:path";
const dir = "ios/App/App/Plugins";
const out = {};
for (const f of fs.readdirSync(dir).filter(f => f.endsWith(".swift"))) {
  const src = fs.readFileSync(path.join(dir, f), "utf8");
  const js = /jsName = "(\w+)"/.exec(src)?.[1];
  if (!js) continue;
  const re = /@objc func (\w+)\(_ call: CAPPluginCall\)/g;
  let m, methods = {};
  const idx = [];
  while ((m = re.exec(src))) idx.push([m[1], m.index]);
  for (let i = 0; i < idx.length; i++) {
    const [name, start] = idx[i];
    const end = i + 1 < idx.length ? idx[i+1][1] : src.length;
    const body = src.slice(start, end);
    const keys = [...body.matchAll(/call\.get(\w*)\("([\w]+)"/g)].map(x => `${x[2]}:${x[1]||"Any"}`);
    const rest = [...body.matchAll(/call\.get(\w*)\(\)/g)].map(x => `(${x[1]})`);
    const resolveShape = [...body.matchAll(/call\.resolve\(\[([^\]]*)\]/g)].map(x => x[1].replace(/\s+/g," ").slice(0,120));
    const hasReject = /call\.reject|\.reject\(/.test(body);
    methods[name] = { keys: [...new Set(keys)], bare: rest, resolve: resolveShape, rejects: hasReject };
  }
  out[js] = methods;
}
console.log(JSON.stringify(out, null, 1));
