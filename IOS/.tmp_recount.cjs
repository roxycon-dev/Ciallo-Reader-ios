const fs=require('fs'),path=require('path');
function bal(s,st){let d=0;for(let i=st;i<s.length;i++){if(s[i]==='{')d++;else if(s[i]==='}'){d--;if(!d)return s.slice(st+1,i);}}return s.slice(st+1);}
const C=/(^|\n)[ \t]*(?:@objc\([^)]*\)\s*)?(?:public\s+|final\s+|open\s+)*class\s+([A-Za-z_]\w*)\s*:\s*([^{\n]+)\{/g;
let td=0,ti=0;
for(const f of fs.readdirSync('ios/App/App/Plugins').filter(x=>x.endsWith('.swift'))){
 const s=fs.readFileSync(path.join('ios/App/App/Plugins',f),'utf8');
 for(const m of s.matchAll(C)){ if(!/\bCAPPlugin\b/.test(m[3]))continue;
  const b=bal(s,m.index+m[0].length-1);
  const d=[...b.matchAll(/CAPPluginMethod\s*\(\s*name:\s*"([^"]+)"/g)].length;
  const i=[...b.matchAll(/@objc\s+func\s+([A-Za-z_]\w*)\s*\(\s*_\s*call\s*:\s*CAPPluginCall/g)].length;
  td+=d;ti+=i;
  console.log((m[2]+'').padEnd(34),'decl',String(d).padStart(2),'impl',String(i).padStart(2));
 }}
console.log('TOTAL declared',td,'implemented',ti);
