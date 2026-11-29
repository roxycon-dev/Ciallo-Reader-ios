// 像素级 diff：Android 截图 vs iOS 截图（同尺寸 1080x1920）
import fs from 'node:fs';
import { PNG } from 'pngjs';
import pixelmatch from 'pixelmatch';

const [, , aPath, bPath, outPath, label] = process.argv;
const a = PNG.sync.read(fs.readFileSync(aPath));
const b = PNG.sync.read(fs.readFileSync(bPath));
const w = Math.min(a.width, b.width);
const h = Math.min(a.height, b.height);
if (a.width !== b.width || a.height !== b.height) {
  console.log(JSON.stringify({ label, sizeMismatch: `${a.width}x${a.height} vs ${b.width}x${b.height}` }));
}
const diff = new PNG({ width: w, height: h });
// 裁到同尺寸再比
const crop = (src) => {
  if (src.width === w && src.height === h) return src;
  const out = new PNG({ width: w, height: h });
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const si = ((src.width * y) + x) << 2;
      const di = ((w * y) + x) << 2;
      out.data[di] = src.data[si]; out.data[di + 1] = src.data[si + 1];
      out.data[di + 2] = src.data[si + 2]; out.data[di + 3] = src.data[si + 3];
    }
  }
  return out;
};
const ca = crop(a), cb = crop(b);
const n = pixelmatch(ca.data, cb.data, diff.data, w, h, { threshold: 0.12 });
if (outPath) fs.writeFileSync(outPath, PNG.sync.write(diff));
console.log(JSON.stringify({ label, w, h, diffPixels: n, totalPixels: w * h, pct: +((n / (w * h)) * 100).toFixed(2) }));