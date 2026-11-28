const fs=require('fs'),path=require('path');
const SW='ios/App/App/Plugins', TS='src/platform/ios-native';
function bal(s,start){let d=0;for(let i=start;i<s.length;i++){if(s[i]==='{')d++;else if(s[i]==='}'){d--;if(!d)return s.slice(start+1,i);}}return s.slice(start+1);}
const CLASS=/(^|\n)[ \t]*(?:@objc\([^)]*\)\s*)?(?:public\s+|final\s+|open\s+)*class\s+([A-Za-z_]\w*)\s*:\s*([^{\n]+)\{/g;
const sw={};
for(const f of fs.readdirSync(SW).filter(x=>x.endsWith('.swift'))){
  const s=fs.readFileSync(path.join(SW,f),'utf8');
  for(const m of s.matchAll(CLASS)){
    const cls=m[2], inherits=m[3];
    if(!/\bCAPPlugin\b/.test(inherits))continue;
    const open=m.index+m[0].length-1, body=bal(s,open);
    const js=(/(?:public\s+)?let\s+jsName\s*=\s*"([^"]+)"/.exec(body)||[])[1];
    sw[cls]={js,file:f,
      decl:[...body.matchAll(/CAPPluginMethod\s*\(\s*name:\s*"([^"]+)"/g)].map(x=>x[1]),
      impl:[...body.matchAll(/@objc\s+func\s+([A-Za-z_]\w*)\s*\(\s*_\s*call\s*:\s*CAPPluginCall/g)].map(x=>x[1])};
  }
}
const br=fs.readFileSync('ios/App/App/ReaderBridgeViewController.swift','utf8');
const regs=[...br.matchAll(/registerPluginInstance\s*\(\s*([A-Za-z_]\w*)\s*\(/g)].map(x=>x[1]);
const out=[];
for(const f of fs.readdirSync(TS).filter(x=>x.endsWith('.ts'))){
  const s=fs.readFileSync(path.join(TS,f),'utf8');
  const ifaces=new Map();
  for(const m of s.matchAll(/interface\s+([A-Za-z_]\w*)[^{]*\{/g)){
    const body=bal(s,m.index+m[0].length-1),names=new Set();
    for(const c of body.matchAll(/([A-Za-z_$][\w$]*)\s*\??\s*\(/g)){
      const bf=body.slice(0,c.index);
      if(/(?:^|[;{},|&\n])\s*$/.test(bf)||/\breadonly\s+$/.test(bf))names.add(c[1]);
    }
    ifaces.set(m[1],names);
  }
  for(const m of s.matchAll(/(?:registerPlugin|register)\s*<([\s\S]{0,1200}?)>\s*\(\s*'([^']+)'\s*\)/g)){
    const t=m[1].trim(),names=new Set();
    if(t.startsWith('{')){const b=bal(t,t.indexOf('{'));
      for(const c of b.matchAll(/([A-Za-z_$][\w$]*)\s*\??\s*\(/g)){const bf=b.slice(0,c.index);if(/(?:^|[;{},|&\n])\s*$/.test(bf))names.add(c[1]);}
    } else for(const id of t.matchAll(/\b([A-Z]\w*)\b/g)){const d=ifaces.get(id[1]);if(d)for(const n of d)names.add(n);}
    out.push({file:f,line:s.slice(0,m.index).split(/\r?\n/).length,plugin:m[2],names:[...names]});
  }
}
const by=new Map();
for(const st of out){const e=by.get(st.plugin)||{iface:new Set(),where:[]};st.names.forEach(n=>e.iface.add(n));e.where.push(`${st.file}:${st.line}`);by.set(st.plugin,e);}
const BASE=new Set(['addListener','removeListener','removeAllListeners','notifyListeners','checkPermissions','requestPermissions']);
const jsToCls=Object.fromEntries(Object.entries(sw).map(([c,v])=>[v.js,c]));
console.log('v1.1 matrix (fixed)');
for(const js of [...by.keys()].sort()){
  const cls=jsToCls[js],s=cls?sw[cls]:null,tsN=by.get(js).iface;
  const only=[...tsN].filter(n=>!BASE.has(n)&&(!s||!(s.decl.includes(n)&&s.impl.includes(n))));
  console.log([js,cls||'--NO-SWIFT--',cls?(regs.includes(cls)?'yes':'NO'):'n/a',s?s.decl.length:0,s?s.impl.length:0,tsN.size,only.join(',')||'-'].join('\t'));
}
console.log('\nSwift plugins:',Object.keys(sw).length,' registrations:',regs.length);
console.log('unreachable from TS:',Object.entries(sw).filter(([c,v])=>!by.has(v.js)).map(([c,v])=>c+'/'+v.js));
console.log('registered but no class:',regs.filter(r=>!sw[r]));
console.log('\nasymmetric decl/impl:');
let any=false;
for(const [c,v] of Object.entries(sw)){
  const dO=v.decl.filter(x=>!v.impl.includes(x)),iO=v.impl.filter(x=>!v.decl.includes(x));
  if(dO.length||iO.length){any=true;console.log(' ',c,'declOnly=',dO,'implOnly=',iO);}
}
if(!any)console.log('  none');
