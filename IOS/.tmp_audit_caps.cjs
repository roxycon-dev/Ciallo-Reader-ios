const fs=require('fs'),path=require('path');
function walk(d,acc=[]){for(const e of fs.readdirSync(d,{withFileTypes:true})){const p=path.join(d,e.name);if(e.isDirectory())walk(p,acc);else if(/\.(ts|tsx)$/.test(e.name))acc.push(p);}return acc;}
const used=new Map();
for(const f of walk('src')){
  const s=fs.readFileSync(f,'utf8');
  for(const m of s.matchAll(/from\s+'(@capacitor[^']*)'/g)){
    const pkg=m[1].split('/').slice(0,2).join('/');
    if(!used.has(pkg))used.set(pkg,new Set());
    used.get(pkg).add(path.relative('.',f).replace(/\\/g,'/'));
  }
}
console.log('=== @capacitor packages imported in src/ ===');
for(const [p,files] of [...used].sort()) console.log(p.padEnd(28),files.size,'file(s)');
const cfg=JSON.parse(fs.readFileSync('ios/App/App/capacitor.config.json','utf8'));
console.log('\n=== packageClassList (native, iOS) ===');
console.log(cfg.packageClassList.join('\n'));
