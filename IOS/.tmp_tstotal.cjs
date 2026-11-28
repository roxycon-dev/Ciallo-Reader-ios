const fs=require('fs'),path=require('path');
function bal(s,st){let d=0;for(let i=st;i<s.length;i++){if(s[i]==='{')d++;else if(s[i]==='}'){d--;if(!d)return s.slice(st+1,i);}}return s.slice(st+1);}
const D='src/platform/ios-native';let total=0;
for(const f of fs.readdirSync(D).filter(x=>x.endsWith('.ts'))){
 const s=fs.readFileSync(path.join(D,f),'utf8');
 const ifaces=new Map();
 for(const m of s.matchAll(/interface\s+([A-Za-z_]\w*)[^{]*\{/g)){
  const b=bal(s,m.index+m[0].length-1),n=new Set();
  for(const c of b.matchAll(/([A-Za-z_$][\w$]*)\s*\??\s*\(/g)){const bf=b.slice(0,c.index);
   if(/(?:^|[;{},|&\n])\s*$/.test(bf)||/\breadonly\s+$/.test(bf))n.add(c[1]);}
  ifaces.set(m[1],n);
 }
 for(const m of s.matchAll(/(?:registerPlugin|register)\s*<([\s\S]{0,1200}?)>\s*\(\s*'([^']+)'\s*\)/g)){
  const t=m[1].trim(),n=new Set();
  if(t.startsWith('{')){const b=bal(t,t.indexOf('{'));for(const c of b.matchAll(/([A-Za-z_$][\w$]*)\s*\??\s*\(/g)){const bf=b.slice(0,c.index);if(/(?:^|[;{},|&\n])\s*$/.test(bf))n.add(c[1]);}}
  else for(const id of t.matchAll(/\b([A-Z]\w*)\b/g)){const d=ifaces.get(id[1]);if(d)for(const x of d)n.add(x);}
  total+=n.size;
 }}
console.log('TS contract members total (all sites, with duplicates across files):',total);
