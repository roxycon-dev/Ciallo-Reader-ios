import { readFileSync, writeFileSync } from 'node:fs';
const f = 'scripts/make-side-by-side.mjs';
let s = readFileSync(f, 'utf8');
const eol = s.includes('\r\n') ? '\r\n' : '\n';

const before = [
  '  {',
  "    id: 'tabbar-panel',",
  '    at: [0.5, 0.925],',
  "    label: 'Tab 栏面板（未选中区）',",
  "    kotlin: 'AppBottomTabBar.kt:313-315 panel@0.70（WenkuTokens.kt:33 PanelLight）',",
  '  },',
  '  {',
  "    id: 'tabbar-selected',",
  '    at: [0.5, 0.912],',
  "    label: 'Tab 栏选中指示块',",
  "    kotlin: 'AppBottomTabBar.kt:339-352 ink@(.07+.045·pressure) 整高胶囊',",
  '  },',
].join(eol);
if (!s.includes(before)) throw new Error('tabbar probes anchor missing');

/**
 * Tab 栏的取样必须按「**Tab 栏内**相对位置」而不是屏幕比例。
 *
 * 实测（2026-11-25，`03-home`）：Android 的 Tab 栏占屏高 90%–96%（下方 96–100% 是
 * `env(safe-area-inset-bottom)` 之外的纸色底边），iOS 占 91%–98% 并一直贴到屏幕底部
 * —— 两边**纵向位置差 1–2 个百分点**。固定 `0.912` 在 Android 落在 Tab 栏上、
 * 在 iOS 落在 Tab 栏上方的纸面，于是量出 Δ210（那正是 `tabbar-selected` 的历史噪声）。
 *
 * 改为 `anchor: 'tabbar'`：先**逐图**测出该侧 Tab 栏的上下边界，再按栏内分位取样。
 * `tabbarSelected` 是「选中指示块」——它只在选中那个 Tab 的横向区间内存在，所以取
 * `x = 0.5`（第 3 个 Tab 的胶囊中心，两侧都是当前页对应的 Tab）。
 */
const after = [
  '  {',
  "    id: 'tabbar-panel',",
  '    at: [0.5, 0.55],',
  "    anchor: 'tabbar',",
  "    label: 'Tab 栏面板（栏内 55%，未选中区）',",
  "    kotlin: 'AppBottomTabBar.kt:313-315 panel@0.70（WenkuTokens.kt:33 PanelLight）',",
  '  },',
  '  {',
  "    id: 'tabbar-selected',",
  '    at: [0.5, 0.5],',
  "    anchor: 'tabbar',",
  "    label: 'Tab 栏选中指示块（栏内 50%）',",
  "    kotlin: 'AppBottomTabBar.kt:339-352 ink@(.07+.045·pressure) 整高胶囊',",
  '  },',
].join(eol);
s = s.replace(before, after);

// 追加 tabBarBounds 探测函数
const fnAnchor = 'function panelTop(img) {';
if (!s.includes(fnAnchor)) throw new Error('panelTop anchor missing');
const fn = [
  '/**',
  ' * Tab 栏的上下边界（归一化 0..1）。',
  ' *',
  ' * 判据：Tab 栏是**半透明面板**（`panel@.70`）压在纸色上，比页面底略亮/略灰；',
  ' * 它在纵向上的分界可由「与页面底（`0.60` 处那一行）的亮度差」找出来。',
  ' * 自下而上扫：页面最底部是 safe-area 的纯纸色（Android 有、iOS 没有），',
  ' * 所以从底部往上找**第一段连续**的「与页面底差 > 4」的带即为 Tab 栏。',
  ' *',
  ' * 返回 `{ top, bottom }`（归一化）；找不到时返回 null（调用方回退到屏幕比例）。',
  ' */',
  'function tabBarBounds(img) {',
  '  const lumAt = (uy) => {',
  '    const { color } = bandMode(img, uy);',
  '    return (color[0] + color[1] + color[2]) / 3;',
  '  };',
  '  const page = lumAt(0.6);',
  '  const isBar = (uy) => Math.abs(lumAt(uy) - page) > 4;',
  '  let bottom = null;',
  '  for (let y = 0.995; y >= 0.75; y -= 0.002) {',
  '    if (isBar(y)) { bottom = y; break; }',
  '  }',
  '  if (bottom === null) return null;',
  '  let top = bottom;',
  '  for (let y = bottom; y >= 0.75; y -= 0.002) {',
  '    if (isBar(y)) top = y;',
  '    else if (bottom - y > 0.01) break;',
  '  }',
  '  return top < bottom ? { top, bottom } : null;',
  '}',
  '',
  fnAnchor,
].join(eol);
s = s.replace(fnAnchor, fn);

writeFileSync(f, s, 'utf8');
console.log('tabbar anchors added');
