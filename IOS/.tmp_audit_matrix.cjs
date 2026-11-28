const fs=require('fs'),path=require('path');
const SW='ios/App/App/Plugins', TS='src/platform/ios-native';
// ---- Swift ----
function bal(s,start){let d=0;for(let i=start;i<s.length;i++){if(s[i]==='{')d++;else if(s[i]==='}'){d--;if(!d)return s.slice(start+1,i);}}return s.slice(start+1);}
const CLASS=/(^|\n)[ \t]*(?:@objc\([^)]*\)\s*)?(?:public\s+|final\s+|open\s+)*class\s+([A-Za-z_]\w*)\s*:\s*([^{\n]+)\{/g;
const sw={};
for(const f of fs.readdirSync(SW).filter(x=>x.endsWith('.swift'))){
  const s=fs.readFileSync(path.join(SW,f),'utf8');
  for(const m of s.matchAll(CLASS)){
    if(!/\bCAPPlugin\b/.test(m[2]))continue;
    const body=bal(s,m.index+m[0].length-1);
    const js=(/(?:public\s+)?let\s+jsName\s*=\s*"([^"]+)"/.exec(body)||[])[1];
    const decl=[...body.matchAll(/CAPPluginMethod\s*\(\s*name:\s*"([^"]+)"/g)].map(x=>x[1]);
    const impl=[...body.matchAll(/@objc\s+func\s+([A-Za-z_]\w*)\s*\(\s*_\s*call\s*:\s*CAPPluginCall/g)].map(x=>x[1]);
    sw[m[1]]={js,file:f,decl,impl};
  }
}
// ---- bridge ----
const br=fs.readFileSync('ios/App/App/ReaderBridgeViewController.swift','utf8');
const regs=[...br.matchAll(/registerPluginInstance\s*\(\s*([A-Za-z_]\w*)\s*\(/g)].map(x=>x[1]);
// ---- TS ----
function ts(){const out=[];
 for(const f of fs.readdirSync(TS).filter(x=>x.endsWith('.ts'))){
  const s=fs.readFileSync(path.join(TS,f),'utf8');
  const ifaces=new Map();
  for(const m of s.matchAll(/interface\s+([A-Za-z_]\w*)[^{]*\{/g)){
    const open=m.index+m[0].length-1,body=bal(s,open);
    const names=new Set();
    for(const c of body.matchAll(/([A-Za-z_$][\w$]*)\s*\??\s*\(/g)){
      const before=body.slice(0,c.index);
      if(/(?:^|[;{},|&\n])\s*$/.test(before)||/\breadonly\s+$/.test(before))names.add(c[1]);
    }
    ifaces.set(m[1],names);
  }
  for(const m of s.matchAll(/(?:registerPlugin|register)\s*<([\s\S]{0,1200}?)>\s*\(\s*'([^']+)'\s*\)/g)){
    const t=m[1].trim(),names=new Set();
    if(t.startsWith('{')){const open=t.indexOf('{'),b=bal(t,open);
      for(const c of b.matchAll(/([A-Za-z_$][\w$]*)\s*\??\s*\(/g)){const bf=b.slice(0,c.index);if(/(?:^|[;{},|&\n])\s*$/.test(bf)||/\breadonly\s+$/.test(bf))names.add(c[1]);}
    } else { for(const id of t.matchAll(/\b([A-Z]\w*)\b/g)) { const d=ifaces.get(id[1]); if(d)for(const n of d)names.add(n); } }
    const line=s.slice(0,m.index).split(/\r?\n/).length;
    out.push({file:f,line,plugin:m[2],names:[...names]});
  }
 } return out;}
const sites=ts();
const byPlugin=new Map();
for(const st of sites){const e=byPlugin.get(st.plugin)||{iface:new Set(),where:[]};st.names.forEach(n=>e.iface.add(n));e.where.push(`${st.file}:${st.line}`);byPlugin.set(st.plugin,e);}
const BASE=new Set(['addListener','removeListener','removeAllListeners','notifyListeners','checkPermissions','requestPermissions']);
const jsToCls=Object.fromEntries(Object.entries(sw).map(([c,v])=>[v.js,c]));
console.log('JSNAME\tCLASS\tREGISTERED\tSWIFTDECL\tSWIFTIMPL\tTSIFACE\tTS_ONLY(absent in Swift)');
for(const js of [...byPlugin.keys()].sort()){
  const cls=jsToCls[js];
  const s=cls?sw[cls]:null;
  const tsN=byPlugin.get(js).iface;
  const only=[...tsN].filter(n=>!BASE.has(n)&&(!s||!(s.decl.includes(n)&&s.impl.includes(n))));
  console.log([js,cls||'--MISSING--',cls?(regs.includes(cls)?'yes':'NO'):'n/a',
    s?s.decl.length:'0', s?s.impl.length:'0', tsN.size, only.join(',')||'-'].join('\t'));
}
console.log('\n--- Swift plugins never reached from TS ---');
for(const [c,v] of Object.entries(sw)) if(!byPlugin.has(v.js)) console.log(' ',c,v.js);
console.log('\n--- registered classes count:',regs.length,'swift plugin classes:',Object.keys(sw).length);
console.log('--- decl/impl symmetric?');
for(const [c,v] of Object.entries(sw)){
  const dOnly=v.decl.filter(x=>!v.impl.includes(x)), iOnly=v.impl.filter(x=>!v.decl.includes(x));
  if(dOnly.length||iOnly.length)console.log(' ',c,'declOnly=',dOnly,'implOnly=',iOnly);
}
