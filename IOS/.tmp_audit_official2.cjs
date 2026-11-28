const fs=require('fs'),path=require('path');
const deps=Object.keys(require('./package.json').dependencies).filter(p=>p.startsWith('@capacitor'));
function walk(d,a=[]){if(!fs.existsSync(d))return a;for(const e of fs.readdirSync(d,{withFileTypes:true})){const p=path.join(d,e.name);if(e.isDirectory()){if(!/^(Tests|test|tests)$/.test(e.name))walk(p,a);}else if(/\.(swift|m)$/.test(e.name))a.push(p);}return a;}
const out=[]; // {pkg, swiftClass, objcName, jsName, file}
for(const p of deps){
  for(const f of walk(path.join('node_modules',p,'ios'))){
    const s=fs.readFileSync(f,'utf8');
    // Swift CAPPlugin subclasses: optional @objc(Name) directly above class decl
    const re=/@objc\(([A-Za-z_]\w*)\)\s*(?:\r?\n)?[^\n]*?class\s+([A-Za-z_]\w*)\s*:\s*([^{\n]+)\{/g;
    for(const m of s.matchAll(re)) if(/\bCAPPlugin\b/.test(m[3])) out.push({pkg:p,swiftClass:m[2],objcName:m[1],file:f,kind:'swift-objc'});
    const re2=/(^|\n)[ \t]*(?:public\s+|final\s+|open\s+)*class\s+([A-Za-z_]\w*)\s*:\s*([^{\n]+)\{/g;
    for(const m of s.matchAll(re2)){ if(!/\bCAPPlugin\b/.test(m[2]))continue;
      const before=s.slice(Math.max(0,m.index-160),m.index);
      const o=/@objc\(([A-Za-z_]\w*)\)\s*$/.exec(before);
      if(o) continue; // already captured
      out.push({pkg:p,swiftClass:m[1],objcName:m[1],file:f,kind:'swift'}); }
    // ObjC: CAP_PLUGIN(ClassName, "jsName",
    for(const m of s.matchAll(/CAP_PLUGIN\s*\(\s*([A-Za-z_]\w*)\s*,\s*"([^"]+)"/g))
      out.push({pkg:p,swiftClass:m[1],objcName:m[1],jsName:m[2],file:f,kind:'objc'});
  }
}
const cfg=JSON.parse(fs.readFileSync('ios/App/App/capacitor.config.json','utf8'));
const list=new Set(cfg.packageClassList);
console.log('PKG\tOBJC CLASS\tKIND\tIN packageClassList');
for(const r of out.sort((a,b)=>a.pkg.localeCompare(b.pkg)))
  console.log([r.pkg,r.objcName,r.kind,list.has(r.objcName)?'yes':'*** NO ***',r.file].join('\t'));
console.log('\n=== packageClassList entries with no installed class ===');
const names=new Set(out.map(r=>r.objcName));
console.log([...list].filter(n=>!names.has(n)));
console.log('\n=== declared deps with no CAPPlugin found ===');
console.log([...new Set(deps)].filter(p=>!out.some(r=>r.pkg===p)));
