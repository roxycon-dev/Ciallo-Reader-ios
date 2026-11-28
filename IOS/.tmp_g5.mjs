import { readFileSync } from "node:fs";
import { decode } from "fast-png";
const load=(f)=>{const i=decode(readFileSync(f));return{w:i.width,h:i.height,d:i.data,c:i.channels};};
const hex=(a)=>"#"+a.map(v=>v.toString(16).padStart(2,"0")).join("");
// 取 Tab 栏左端（胶囊外、页面底色）与栏内，判断栏是否整体偏绿
for (const [n,f] of [["AND","docs/UI_PARITY/06-statistics/android-statistics.png"],["IOS","docs/UI_PARITY/06-statistics/ios-statistics.png"]]) {
  const img=load(f);
  const at=(ux,uy)=>{const x=Math.round(img.w*ux),y=Math.round(img.h*uy);const i=(y*img.w+x)*img.c;return hex([img.d[i],img.d[i+1],img.d[i+2]]);};
  console.log(`\n=== ${n} ===`);
  console.log(`  栏外左侧 0.03,0.93 ${at(0.03,0.93)}`);
  console.log(`  栏内     0.50,0.93 ${at(0.50,0.93)}`);
  console.log(`  栏上方   0.50,0.88 ${at(0.50,0.88)}`);
  console.log(`  页面底   0.50,0.60 ${at(0.50,0.60)}`);
}
