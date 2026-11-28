import { readFileSync } from "node:fs";
import { decode } from "fast-png";
const load=(f)=>{const i=decode(readFileSync(f));return{w:i.width,h:i.height,d:i.data,c:i.channels};};
const hex=(a)=>"#"+a.map(v=>v.toString(16).padStart(2,"0")).join("");
const band=(img,uy)=>{const y=Math.min(img.h-1,Math.round(uy*(img.h-1)));const m=new Map();
 for(let x=Math.round(img.w*0.05);x<Math.round(img.w*0.95);x+=2){const i=(y*img.w+x)*img.c;const k=`${img.d[i]},${img.d[i+1]},${img.d[i+2]}`;m.set(k,(m.get(k)??0)+1);}
 let b=null,bn=-1;for(const[k,n]of m)if(n>bn){bn=n;b=k;}const[r,g,bl]=b.split(",").map(Number);return[hex([r,g,bl]),bn];};
for (const [n,f] of [["AND","docs/UI_PARITY/05-discover/android-discover.png"],["IOS","docs/UI_PARITY/05-discover/ios-discover.png"]]) {
  const img=load(f);
  console.log(`\n=== ${n} (${img.w}x${img.h}) ===`);
  for (const p of [0.05,0.15,0.30,0.45,0.60,0.75,0.86,0.88,0.90,0.92,0.94,0.96]) {
    const [c,cnt]=band(img,p);
    console.log(`  ${(p*100).toFixed(0)}%  ${c}  n=${cnt}`);
  }
}
