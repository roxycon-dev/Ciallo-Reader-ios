import fs from 'node:fs';
const t = fs.readFileSync('.tmp_triage/step3_full.txt','utf8').split(/\r?\n/);
let tests=0; const touched=[]; const perTest=[];
for (const line of t) {
  if (/^tests\/.*\.(ts|tsx)$/.test(line)) { tests++; perTest.push({name:line, files:[]}); }
  else if (/^\s+asserts on:/.test(line) && perTest.length) {
    const f = line.replace(/^\s+asserts on:\s*/,'').split(/,\s*/).map(s=>s.trim()).filter(Boolean);
    perTest[perTest.length-1].files.push(...f);
    touched.push(...f);
  }
}
const uniq = [...new Set(touched)];
const counts = uniq.map(f=>({f, n: perTest.filter(p=>p.files.includes(f)).length})).sort((a,b)=>b.n-a.n);
console.log(`tests=${tests} distinctTouchedFiles=${uniq.length}`);
console.log(counts.slice(0,5).map(c=>`${c.n}\t${c.f}`).join('\n'));
