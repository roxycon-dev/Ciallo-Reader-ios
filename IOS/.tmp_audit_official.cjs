const fs=require('fs'),path=require('path');
const pkgs=['@capacitor/app','@capacitor/browser','@capacitor/device','@capacitor/filesystem','@capacitor/haptics','@capacitor/keyboard','@capacitor/network','@capacitor/preferences','@capacitor/splash-screen','@capacitor/status-bar','@capacitor-community/sqlite'];
function walk(d,a=[]){if(!fs.existsSync(d))return a;for(const e of fs.readdirSync(d,{withFileTypes:true})){const p=path.join(d,e.name);if(e.isDirectory()){if(e.name!=='Tests'&&e.name!=='test')walk(p,a);}else if(e.name.endsWith('.swift'))a.push(p);}return a;}
const CLASS=/class\s+([A-Za-z_]\w*)\s*:\s*([^{\n]+)\{/g;
const cfg=JSON.parse(fs.readFileSync('ios/App/App/capacitor.config.json','utf8'));
const list=new Set(cfg.packageClassList);
for(const p of pkgs){
  const files=walk(path.join('node_modules',p,'ios'));
  const found=new Set(),jsn=new Set();
  for(const f of files){const s=fs.readFileSync(f,'utf8');
    for(const m of s.matchAll(CLASS)){ if(/\b(?:CAPPlugin|CAPBridgedPlugin)\b/.test(m[2])) found.add(m[1]); }
    for(const m of s.matchAll(/(?:let|var)\s+jsName\s*=\s*"([^"]+)"/g)) jsn.add(m[1]);
  }
  const present=[...found].filter(c=>list.has(c));
  console.log(p.padEnd(28),'CAPPlugin classes:',[...found].join(',')||'(none)','| jsName:',[...jsn].join(',')||'(none)','| IN packageClassList:',present.join(',')||'*** NONE ***');
}
