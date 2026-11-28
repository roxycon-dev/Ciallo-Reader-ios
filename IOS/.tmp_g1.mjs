import { readFileSync } from "node:fs";
import { decode } from "fast-png";
const load=(f)=>{const i=decode(readFileSync(f));return{w:i.width,h:i.height,d:i.data,c:i.channels};};
const px=(img,x,y)=>{const i=(Math.round(y)*img.w+Math.round(x))*img.c;return[img.d[i],img.d[i+1],img.d[i+2]];};
const hex=(a)=>"#"+a.map(v=>v.toString(16).padStart(2,"0")).join("");
// Tab 栏左右两侧的**栏外**（页面底）与**栏内**对比，判断是「栏内被染色」还是「整页都绿」
for (const [n,f] of [["AND","docs/UI_PARITY/05-discover/android-discover.png"],["IOS","docs/UI_PARITY/05-discover/ios-discover.png"]]) {
  const img=load(f);
  const y092 = img.h*0.92, y050 = img.h*0.50;
  console.log(`\n=== ${n} ===`);
  console.log(`  y=50%  left 2%  ${hex(px(img,img.w*0.02,y050))}   center ${hex(px(img,img.w*0.5,y050))}`);
  console.log(`  y=92%  left 2%  ${hex(px(img,img.w*0.02,y092))}   center ${hex(px(img,img.w*0.5,y092))}`);
}
