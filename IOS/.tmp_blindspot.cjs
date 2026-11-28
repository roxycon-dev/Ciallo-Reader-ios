// Replicate the sibling test's alias detection to see if indirect calls are caught.
const TS_REGISTER_RE=/(?:registerPlugin|register)\s*<([\s\S]{0,1200}?)>\s*\(\s*'([^']+)'\s*\)/g;
function aliasesFor(source,index){
  const win=source.slice(Math.max(0,index-400),index),a=new Set();
  const cases=[/([A-Za-z_$][\w$]*)\s*\?\?=\s*$/,/([A-Za-z_$][\w$]*)\s*\?\?=\s*nonThenablePlugin\(\s*$/,
    /([A-Za-z_$][\w$]*)\s*:\s*[^;=\n]*=\s*(?:await\s+)?(?:nonThenablePlugin\(\s*)?$/,
    /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:await\s+)?(?:nonThenablePlugin\(\s*)?$/];
  for(const p of cases){const m=p.exec(win); if(m?.[1])a.add(m[1]);}
  return [...a];
}
const src=`
let device: ProcessExitDevice | null = null;
function resolveDevice(): ProcessExitDevice {
  device ??= registerPlugin<ProcessExitDevice>('ReaderDevice');
  return device;
}
export async function read(n: number) {
  const r = await resolveDevice().processExitReasons?.({ maxRecords: n });
  return r;
}
`;
let m; TS_REGISTER_RE.lastIndex=0;
while((m=TS_REGISTER_RE.exec(src))){
  const aliases=aliasesFor(src,m.index);
  console.log('plugin:',m[2],'aliases:',aliases);
  for(const alias of aliases){
    const callRe=new RegExp(`(?:^|[^\\w$.])(?:this\\.)?${alias}\\s*\\??\\.\\s*([A-Za-z_$][\\w$]*)\\s*\\(`,'g');
    const hits=[...src.matchAll(callRe)].map(c=>c[1]);
    console.log(`  calls via "${alias}":`,hits.length?hits:'(none detected)');
  }
}
console.log('\nGround truth: source DOES call processExitReasons at resolveDevice().processExitReasons?.(...)');
