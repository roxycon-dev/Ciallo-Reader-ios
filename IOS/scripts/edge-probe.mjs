/**
 * `edge-probe.mjs` —— 精确测量玻璃卡描边色（Android vs iOS）。
 *
 * 做法：
 *   1. 在页面中部找一个「横向长直边」——沿 x 扫描，统计每行「与上下 8px 都不同」的像素占比，
 *      占比 > 60% 的行才是卡片边界（文字/图标不可能横跨整行）。
 *   2. 对这些行的**非边缘 20..80% 区间**取逐像素平均，得到该边的代表色。
 *   3. Android 与 iOS 逐边对比。
 *
 * 用法：node scripts/edge-probe.mjs [screen ...]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { decode } from 'fast-png';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const parityDir = path.join(root, 'docs', 'UI_PARITY');

function load(file) {
  const img = decode(fs.readFileSync(file));
  const { width, height, data, channels } = img;
  return {
    width,
    height,
    px: (x, y) => {
      const i = (y * width + x) * channels;
      return [data[i], data[i + 1], data[i + 2]];
    },
  };
}

const dist = (a, b) => Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]));

/** 找出所有「几乎横跨整行」的水平边界行。 */
function horizontalEdges(img, fromFrac = 0.12, toFrac = 0.55) {
  const rows = [];
  const y0 = Math.floor(img.height * fromFrac);
  const y1 = Math.floor(img.height * toFrac);
  for (let y = y0; y < y1; y += 1) {
    let hits = 0;
    let total = 0;
    for (let x = Math.floor(img.width * 0.2); x < Math.floor(img.width * 0.8); x += 2) {
      const c = img.px(x, y);
      const up = img.px(x, Math.max(0, y - 8));
      const down = img.px(x, Math.min(img.height - 1, y + 8));
      total += 1;
      if (dist(c, up) > 6 && dist(c, down) > 6) hits += 1;
    }
    if (total > 0 && hits / total > 0.6) rows.push(y);
  }
  return rows;
}

/** 某一行在 x∈[20%,80%] 的平均色。 */
function rowAverage(img, y) {
  let r = 0;
  let g = 0;
  let b = 0;
  let n = 0;
  for (let x = Math.floor(img.width * 0.2); x < Math.floor(img.width * 0.8); x += 1) {
    const c = img.px(x, y);
    r += c[0];
    g += c[1];
    b += c[2];
    n += 1;
  }
  return [Math.round(r / n), Math.round(g / n), Math.round(b / n)];
}

const hex = ([r, g, b]) => `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;

const screens = process.argv.slice(2).length
  ? process.argv.slice(2)
  : fs
      .readdirSync(parityDir)
      .filter((f) => f.startsWith('android-') && f.endsWith('.png'))
      .map((f) => f.replace(/^android-/, '').replace(/\.png$/, ''));

for (const screen of screens) {
  const aFile = path.join(parityDir, `android-${screen}.png`);
  const iFile = path.join(parityDir, `ios-${screen}.png`);
  if (!fs.existsSync(aFile) || !fs.existsSync(iFile)) {
    console.log(`## ${screen}: 缺图`);
    continue;
  }
  const a = load(aFile);
  const i = load(iFile);
  const aRows = horizontalEdges(a).slice(0, 4);
  const iRows = horizontalEdges(i).slice(0, 4);
  console.log(`\n## ${screen}`);
  console.log(`  Android 边界行 ${aRows.join(',')}`);
  for (const y of aRows) console.log(`    y=${String(y)} ${hex(rowAverage(a, y))}`);
  console.log(`  iOS 边界行 ${iRows.join(',')}`);
  for (const y of iRows) console.log(`    y=${String(y)} ${hex(rowAverage(i, y))}`);
}
