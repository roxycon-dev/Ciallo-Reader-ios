import { readFileSync, writeFileSync } from 'node:fs';
const f = 'scripts/make-side-by-side.mjs';
let s = readFileSync(f, 'utf8');
const eol = s.includes('\r\n') ? '\r\n' : '\n';

// 1) tabBar 边界
const anchorBefore = '  const panelTopA = panelTop(probeImgA);' + eol + '  const panelTopI = panelTop(probeImgI);';
if (!s.includes(anchorBefore)) throw new Error('panelTop call anchor missing');
const anchorAfter = anchorBefore + eol + '  /** Tab 栏边界（`anchor: \'tabbar\'` 的取样点以它为原点半区）。 */' + eol +
  '  const tabBarA = tabBarBounds(probeImgA);' + eol +
  '  const tabBarI = tabBarBounds(probeImgI);';
s = s.replace(anchorBefore, anchorAfter);

// 2) anchorY 支持 tabbar
const yBefore = [
  '  const anchorY = (probe, panelTop) => {',
  '    const [ux, uy] = probe.at;',
  "    if (probe.anchor === 'panel' && panelTop !== null) {",
  '      // 面板内相对位置：顶边 + （面板可视高度）× uy',
  '      return [ux, panelTop + (PANEL_BOTTOM - panelTop) * uy];',
  '    }',
  '    return [ux, uy];',
  '  };',
].join(eol);
if (!s.includes(yBefore)) throw new Error('anchorY anchor missing');
const yAfter = [
  '  const anchorY = (probe, panelTop, tabBar) => {',
  '    const [ux, uy] = probe.at;',
  "    if (probe.anchor === 'panel' && panelTop !== null) {",
  '      // 面板内相对位置：顶边 + （面板可视高度）× uy',
  '      return [ux, panelTop + (PANEL_BOTTOM - panelTop) * uy];',
  '    }',
  "    if (probe.anchor === 'tabbar' && tabBar !== null) {",
  '      // Tab 栏内相对位置：栏顶 + 栏高 × uy（避开 safe-area 造成的纵向位置差）',
  '      return [ux, tabBar.top + (tabBar.bottom - tabBar.top) * uy];',
  '    }',
  '    return [ux, uy];',
  '  };',
].join(eol);
s = s.replace(yBefore, yAfter);

// 3) 调用点传第三参
s = s.replace(/anchorY\(probe, panelTopA\)/g, 'anchorY(probe, panelTopA, tabBarA)');
s = s.replace(/anchorY\(probe, panelTopI\)/g, 'anchorY(probe, panelTopI, tabBarI)');

// 4) useBand：含 anchor 的屏也要走 band
s = s.replace(
  '  const useBand = Object.hasOwn(SCREEN_PROBES, screen);',
  '  /** 有 `anchor` 的屏（`tabbar` / `panel`）也必须走扫描带 —— 单点会被字/图标骗到。 */' + eol +
  '  const useBand = Object.hasOwn(SCREEN_PROBES, screen) || probeSet.some((probe) => probe.anchor !== undefined);',
);
writeFileSync(f, s, 'utf8');
console.log('tabbar wired');
