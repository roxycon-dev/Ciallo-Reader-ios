/**
 * `pixel-diff.mjs` —— 逐屏像素对比：把 Android 截图与 iOS 截图缩到同一尺寸后，
 * 输出「关键取样点」的实测色值 + 差异表（`docs/UI_PARITY/<screen>/diff.md` 的数据源）。
 *
 * 用法：node scripts/pixel-diff.mjs [screen ...]
 *   不给参数 = 全部已存在的屏。
 *
 * 取样点不是随便挑的：它们对应 Kotlin 里有明确出处的**结构位置**（页面底、卡片底、
 * 正文墨、Tab 栏面板、选中指示块、发丝线），每一点都能回指一行 Kotlin。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { decode, encode } from 'fast-png';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const parityDir = path.join(root, 'docs', 'UI_PARITY');

/** 最近邻缩放到目标尺寸（只为取样，不做插值美化）。 */
function resize(img, targetW, targetH) {
  const { width, height, data, channels } = img;
  const out = new Uint8Array(targetW * targetH * channels);
  for (let y = 0; y < targetH; y += 1) {
    const sy = Math.min(height - 1, Math.floor((y * height) / targetH));
    for (let x = 0; x < targetW; x += 1) {
      const sx = Math.min(width - 1, Math.floor((x * width) / targetW));
      const si = (sy * width + sx) * channels;
      const di = (y * targetW + x) * channels;
      for (let c = 0; c < channels; c += 1) out[di + c] = data[si + c];
    }
  }
  return { width: targetW, height: targetH, data: out, channels };
}

function pixelAt(img, x, y) {
  const px = Math.min(img.width - 1, Math.max(0, Math.round(x)));
  const py = Math.min(img.height - 1, Math.max(0, Math.round(y)));
  const i = (py * img.width + px) * img.channels;
  return [img.data[i], img.data[i + 1], img.data[i + 2]];
}

const hex = ([r, g, b]) =>
  `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;

function delta(a, b) {
  return Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]));
}

/**
 * 取样点（比例坐标，0..1）—— 每个点带 Kotlin 出处与「该点应该是什么」。
 */
const PROBES = [
  {
    id: 'page-bg',
    at: [0.5, 0.42],
    label: '页面底（内容区空白处）',
    kotlin: 'Theme.kt:82 background = WenkuTokens.kt:32 PaperLight(#F4F3EF) / :38 PaperDark(#191919)',
  },
  {
    id: 'page-bg-top',
    at: [0.06, 0.30],
    label: '页面底（左缘）',
    kotlin: 'Theme.kt:82 background（同 page-bg）',
  },
  {
    id: 'header-title',
    at: [0.12, 0.09],
    label: '页头标题墨色',
    kotlin: 'Theme.kt:86-87 onBackground/onSurface = WenkuTokens.kt:35 InkLight(#161613)',
  },
  {
    id: 'card-surface',
    at: [0.5, 0.075],
    label: '页头玻璃卡内部',
    kotlin: 'GlassCard.kt:265 tint = surface.copy(alpha=.82) = WenkuTokens.kt:33 PanelLight(#FDFCFA)',
  },
  {
    id: 'tabbar-panel',
    at: [0.5, 0.925],
    label: 'Tab 栏面板（未选中区）',
    kotlin: 'AppBottomTabBar.kt:313-315 panel@0.70（WenkuTokens.kt:33 PanelLight）',
  },
  {
    id: 'tabbar-selected',
    at: [0.5, 0.912],
    label: 'Tab 栏选中指示块',
    kotlin: 'AppBottomTabBar.kt:339-352 ink@(.07+.045·pressure) 整高胶囊（WenkuTokens.kt:35 InkLight）',
  },
];

function loadShot(file) {
  if (!fs.existsSync(file)) return null;
  const buf = fs.readFileSync(file);
  const img = decode(buf);
  return resize(img, 400, 866);
}

const wanted = process.argv.slice(2);
const screens = wanted.length > 0
  ? wanted
  : fs
      .readdirSync(parityDir)
      .filter((f) => f.startsWith('android-') && f.endsWith('.png'))
      .map((f) => f.replace(/^android-/, '').replace(/\.png$/, ''));

const report = [];
for (const screen of screens) {
  const androidFile = path.join(parityDir, `android-${screen}.png`);
  const iosFile = path.join(parityDir, `ios-${screen}.png`);
  const android = loadShot(androidFile);
  const ios = loadShot(iosFile);
  if (android === null || ios === null) {
    report.push({
      screen,
      status: 'missing',
      detail: `${android === null ? 'android 缺失 ' : ''}${ios === null ? 'ios 缺失' : ''}`.trim(),
    });
    continue;
  }
  const rows = [];
  for (const probe of PROBES) {
    const [ux, uy] = probe.at;
    const a = pixelAt(android, ux * android.width, uy * android.height);
    const b = pixelAt(ios, ux * ios.width, uy * ios.height);
    rows.push({
      id: probe.id,
      label: probe.label,
      kotlin: probe.kotlin,
      android: hex(a),
      ios: hex(b),
      delta: delta(a, b),
    });
  }
  const worst = rows.reduce((m, r) => (r.delta > m.delta ? r : m), rows[0]);
  report.push({ screen, status: 'compared', rows, worst });
}

for (const entry of report) {
  if (entry.status !== 'compared') {
    console.log(`\n## ${entry.screen} —— ${entry.status}（${entry.detail}）`);
    continue;
  }
  console.log(`\n## ${entry.screen}（最大差异 ${entry.worst.id} Δ${entry.worst.delta}）`);
  console.log('| 取样点 | Android | iOS | Δ | Kotlin 权威 |');
  console.log('|---|---|---|---|---|');
  for (const r of entry.rows) {
    const flag = r.delta > 12 ? ' ⚠️' : r.delta > 4 ? ' ·' : '';
    console.log(`| ${r.label} | ${r.android}${flag} | ${r.ios}${flag} | ${r.delta} | \`${r.kotlin}\` |`);
  }
}

fs.writeFileSync(path.join(root, '.tmp', 'pixel-diff.json'), JSON.stringify(report, null, 1), 'utf8');
console.log('\n（数据写入 .tmp/pixel-diff.json）');
