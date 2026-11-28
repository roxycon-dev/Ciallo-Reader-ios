// Does the sibling test see ANY call to processExitReasons? Replicate its full member collection.
const RE=/(?:registerPlugin|register)\s*<([\s\S]{0,1200}?)>\s*\(\s*'([^']+)'\s*\)/g;
const src=require('fs').readFileSync('src/platform/ios-native/processExitHistory.ts','utf8');
let m; RE.lastIndex=0;
const aliasCalls=[];
while((m=RE.exec(src))){
  const win=src.slice(Math.max(0,m.index-400),m.index);
  const al=/([A-Za-z_$][\w$]*)\s*\?\?=\s*$/.exec(win);
  if(al){
    const re=new RegExp(`(?:^|[^\\w$.])(?:this\\.)?${al[1]}\\s*\\??\\.\\s*([A-Za-z_$][\\w$]*)\\s*\\(`,'g');
    for(const c of src.matchAll(re)) aliasCalls.push(al[1]+'.'+c[1]);
  }
}
console.log('alias-detected calls:',aliasCalls);
console.log('ground truth: line 120 calls processExitReasons via resolveDevice()');
console.log('=> detected?', aliasCalls.some(c=>c.includes('processExitReasons')));
