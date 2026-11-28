const alias='device';
const tests=[
 `await device.processExitReasons({ maxRecords: n });`,
 `await device.processExitReasons?.({ maxRecords: n });`,
 `await device?.processExitReasons({ maxRecords: n });`,
 `await resolveDevice().processExitReasons({ maxRecords: n });`,
];
const re=new RegExp(`(?:^|[^\\w$.])(?:this\\.)?${alias}\\s*\\??\\.\\s*([A-Za-z_$][\\w$]*)\\s*\\(`,'g');
for(const t of tests){
  const m=[...t.matchAll(re)].map(x=>x[1]);
  console.log((m.length?'DETECTED ':'*** MISSED ***').padEnd(14), t.trim());
}
