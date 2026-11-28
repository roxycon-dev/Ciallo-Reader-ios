const fs=require('fs'),path=require('path');
function walk(d,a=[]){for(const e of fs.readdirSync(d,{withFileTypes:true})){const p=path.join(d,e.name);if(e.isDirectory())walk(p,a);else if(/\.(ts|tsx)$/.test(e.name))a.push(p);}return a;}
const imp=new Set();
for(const f of walk('src')){const s=fs.readFileSync(f,'utf8');
 for(const m of s.matchAll(/from\s+'(@capacitor(?:-community)?\/[^']+)'/g))imp.add(m[1].split('/').slice(0,2).join('/'));}
const cfg=JSON.parse(fs.readFileSync('ios/App/App/capacitor.config.json','utf8'));
const deps=Object.keys(JSON.parse(fs.readFileSync('package.json','utf8')).dependencies).filter(p=>/^@capacitor(?:-community)?\//.test(p)&&p!=='@capacitor/core');
console.log('declared deps not imported in src/:');
for(const d of deps) if(!imp.has(d)) console.log('  ',d);
console.log('(empty = every declared plugin dep is actually used)');
