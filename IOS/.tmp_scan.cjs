const fs=require('fs');
const j=JSON.parse(fs.readFileSync('tests/fixtures/parityLedger.json','utf8'));
const targets=['com/example/ui/comic/ComicSceneFx.kt','com/example/ui/wenku/WenkuCoverFlight.kt','com/example/ui/comic/ComicReaderChrome.kt','com/example/ui/components/PullOutMotion.kt','com/example/god/GodRankingShared.kt','com/example/ui/wenku/WenkuReflow.kt','com/example/ui/comic/ComicReaderSheets.kt','com/example/ui/wenku/WenkuTokens.kt'];
const files=[];
(function walk(d){for(const n of fs.readdirSync(d)){const p=d+'/'+n;const s=fs.statSync(p);if(s.isDirectory())walk(p);else if(/\.tsx?$/.test(p))files.push(p);}})('src');
const src=fs.readFileSync;
for(const t of targets){
  const f=j.scan.find(s=>s.rel===t);
  console.log('\n#### '+t+'  owners='+f.owners.join(','));
  for(const d of f.decls){
    if(d.status!=='named') continue;
    let found=null;
    for(const p of f.owners){
      if(!fs.existsSync(p)) continue;
      const lines=src(p,'utf8').split(/\r?\n/);
      for(let i=0;i<lines.length;i++){
        const line=lines[i];
        const re=new RegExp('\\b'+d.name.replace(/[$]/g,'\\$')+'\\b');
        if(re.test(line)){
          const exported=/^\s*export\s+(declare\s+)?(async\s+)?(function|const|let|var|class|interface|type|enum)\s+/.test(line)||/^\s*export\s+(type\s+)?\{/.test(line);
          const comment=/^\s*(\*|\/\/|\/\*)/.test(line);
          found={file:p,line:i+1,exported,comment,text:line.trim().slice(0,90)};
          if(exported&&!comment) break;
        }
      }
      if(found&&found.exported&&!found.comment) break;
    }
    console.log(('  '+d.name).padEnd(32)+' '+(found?(found.exported?'EXPORT':'ref   ')+' '+found.file+':'+found.line+(found.comment?' [comment]':''):'** NO REF **'));
  }
}
