const fs=require('fs'),path=require('path');
const dir='src/platform/ios-native';
const files=fs.readdirSync(dir).filter(f=>f.endsWith('.ts'));
const RE=/(?:registerPlugin|register)\s*<([\s\S]{0,1200}?)>\s*\(\s*'([^']+)'\s*\)/g;
for(const f of files){
  const s=fs.readFileSync(path.join(dir,f),'utf8');
  let m;
  while((m=RE.exec(s))){
    const t=m[1].trim();
    // is the type arg a bare identifier declared in THIS file?
    const ident=/^[A-Za-z_]\w*$/.test(t)?t:null;
    let local=false;
    if(ident){ local=new RegExp('(?:interface|type)\\s+'+ident+'\\b').test(s); }
    const line=s.slice(0,m.index).split(/\r?\n/).length;
    console.log(`${f}:${line}\t${m[2]}\t${ident?('ident:'+ident+(local?' LOCAL':' *** CROSS-FILE ***')):'inline-object'}`);
  }
}
