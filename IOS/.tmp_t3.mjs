import { readFileSync, writeFileSync } from 'node:fs';
const f = 'scripts/make-side-by-side.mjs';
let s = readFileSync(f, 'utf8');
const eol = s.includes('\r\n') ? '\r\n' : '\n';

const start = s.indexOf('/**' + eol + ' * Tab 栏的上下边界（归一化 0..1）');
if (start === -1) throw new Error('doc start missing');
const endMarker = '  return top < bottom ? { top, bottom } : null;' + eol + '}' + eol;
const endIdx = s.indexOf(endMarker, start);
if (endIdx === -1) throw new Error('end missing');
const to = endIdx + endMarker.length;

const replacement = [
  '/**',
  ' * Tab 栏的上下边界（归一化 0..1）。',
  ' *',
  ' * 判据（2026-11-25 实测校准）：Tab 栏是**半透明面板** `panel@.70` 压在纸色上 ——',
  ' * 亮度与页面底的差落在 **[2, 12]** 这个窄带里：',
  ' *   · 差 < 2：还是纸色本身（`#f4f3ef` vs `#f0f1ec` 这类主题抖动）',
  ' *   · 差 > 12：是列表内容（深色封面、文字行、卡片边框）',
  ' * 上一版用 `> 4`（无上界），于是 `04-library` 的 iOS 侧测到了列表里的 `#d9d8d5`、',
  ' * `05-discover` 的 Android 侧测到了深色卡 `#343332` —— 都不是 Tab 栏。',
  ' *',
  ' * 扫描方向：自下而上。Android 的 Tab 栏下方还有 safe-area 的纯纸色底边（96–100%），',
  ' * iOS 的 Tab 栏一直贴到屏幕底；自下而上找**第一段满足窄带**的连续带即可。',
  ' *',
  ' * 返回 `{ top, bottom }`（归一化）；找不到时返回 null（调用方回退到屏幕比例）。',
  ' */',
  'function tabBarBounds(img) {',
  '  const lumAt = (uy) => {',
  '    const { color } = bandMode(img, uy);',
  '    return (color[0] + color[1] + color[2]) / 3;',
  '  };',
  '  const PAGE_ANCHOR = 0.60;',
  '  const page = lumAt(PAGE_ANCHOR);',
  '  /** 与页面底的亮度差落在窄带内才算 Tab 栏。 */',
  '  const MIN_DELTA = 2;',
  '  const MAX_DELTA = 12;',
  '  const isBar = (uy) => {',
  '    const delta = Math.abs(lumAt(uy) - page);',
  '    return delta >= MIN_DELTA && delta <= MAX_DELTA;',
  '  };',
  '  /** 需要连续多少行都在带内才算（≈0.4% 屏高，滤掉发丝线与抗锯齿）。 */',
  '  const STABLE = 8;',
  '  let bottom = null;',
  '  let run = 0;',
  '  for (let y = 0.995; y >= 0.75; y -= 0.002) {',
  '    if (isBar(y)) {',
  '      run += 1;',
  '      if (run === STABLE) bottom = y + 0.002 * (STABLE - 1);',
  '    } else {',
  '      run = 0;',
  '    }',
  '  }',
  '  if (bottom === null) return null;',
  '  let top = bottom;',
  '  run = 0;',
  '  for (let y = bottom; y >= 0.75; y -= 0.002) {',
  '    if (isBar(y)) {',
  '      run += 1;',
  '      top = y;',
  '    } else if (run > 0) {',
  '      break;',
  '    }',
  '  }',
  '  return top < bottom ? { top, bottom } : null;',
  '}',
  '',
].join(eol);

s = s.slice(0, start) + replacement + s.slice(to);
writeFileSync(f, s, 'utf8');
console.log('tabBarBounds tightened');
