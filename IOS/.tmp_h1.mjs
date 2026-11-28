import { readFileSync, writeFileSync } from 'node:fs';
const f = 'scripts/make-side-by-side.mjs';
let s = readFileSync(f, 'utf8');
const eol = s.includes('\r\n') ? '\r\n' : '\n';

// 在 SCREEN_PROBES 里加 home / library / discover / statistics / settings 的专属点
const anchor = "const SCREEN_PROBES = {";
if (!s.includes(anchor)) throw new Error('SCREEN_PROBES anchor missing');
const insert = [
  'const SCREEN_PROBES = {',
  '  /**',
  '   * `03-home`：首页四个纵向区段的**结构位置**。',
  '   *',
  '   * 通用六点在首页上量到的是「这一行有没有字」——首页内容随书架本书数变化，',
  '   * Android 10 本 / iOS 3 本时「继续阅读」卡片的位置、书架起始行都不同，',
  '   * 0.42 处一侧落在卡片里、一侧落在书架网格里（实测 Δ229）。',
  '   *',
  '   * 这里改用「页头玻璃卡 / 分区标题行 / 书架区两侧留白 / Tab 栏」四类**一定存在**的',
  '   * 结构件。读不到的那一项会退化成页面底色，Δ 自然就小 —— 不会伪造一致性。',
  '   */',
  '  home: [',
  '    { id: \'header-card\', at: [0.5, 0.075], label: \'页头玻璃卡内部\', kotlin: \'GlassCard.kt:265 tint = surface@.82；WenkuGlass.kt:157 panel@.72\' },',
  '    { id: \'section-band\', at: [0.5, 0.14], label: \'页头卡下方留白\', kotlin: \'Theme.kt:82 background = PaperLight\' },',
  '    { id: \'shelf-gutter\', at: [0.02, 0.72], label: \'书架区左缘留白\', kotlin: \'Theme.kt:82 background\' },',
  '    { id: \'tabbar-panel\', at: [0.5, 0.55], anchor: \'tabbar\', label: \'Tab 栏面板（栏内 55%）\', kotlin: \'AppBottomTabBar.kt:313-315 panel@0.70\' },',
  '  ],',
].join(eol);
s = s.replace(anchor, insert);
writeFileSync(f, s, 'utf8');
console.log('home probes added');
