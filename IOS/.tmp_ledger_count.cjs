const fs=require('fs');
function scan(file){const s=fs.readFileSync(file,'utf8');const re=/'([^']+\.kt)'\s*:\s*\[/g;let m,keys=[];const start=s.indexOf('const FILE_MAP = {');const end=s.indexOf('\n};',start);const body=s.slice(start,end);while((m=re.exec(body)))keys.push(m[1]);const uniq=new Set(keys);const dupKeys=[...uniq].filter(k=>keys.filter(x=>x===k).length>1);return{entries:keys.length,unique:uniq.size,dups:dupKeys.length,extra:keys.length-uniq.size,dupKeys};}
console.log('WORK', JSON.stringify(scan('scripts/parityLedger.mjs'),null,0));
