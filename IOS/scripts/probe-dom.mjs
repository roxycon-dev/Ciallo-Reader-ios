/**
 * `probe-dom.mjs` —— 用 WebKit 打开页面，直接读关键元素的 `getComputedStyle`。
 * 比截图反推可靠：能看到「哪条规则赢了」与最终色值。
 *
 * 用法：node scripts/probe-dom.mjs [url]
 */
import { webkit, devices } from '@playwright/test';

const url = process.argv[2] ?? 'http://127.0.0.1:4180/';

const browser = await webkit.launch();
const context = await browser.newContext({ ...devices['iPhone 14 Pro'] });
const page = await context.newPage();
await page.goto(url, { waitUntil: 'networkidle', timeout: 60_000 });
await page.waitForTimeout(3000);

/** 跳过 onboarding，进设置页。 */
const skip = page.getByRole('button', { name: '跳过' });
if ((await skip.count()) > 0) {
  await skip.first().click();
  await page.waitForTimeout(2000);
}
const settingsTab = page.getByRole('button', { name: '设置' }).first();
if ((await settingsTab.count()) > 0) {
  await settingsTab.click();
  await page.waitForTimeout(1500);
}

const report = await page.evaluate(() => {
  const out = [];
  const pick = (sel) => {
    const el = document.querySelector(sel);
    if (!el) return { sel, missing: true };
    const cs = getComputedStyle(el);
    return {
      sel,
      background: cs.backgroundColor,
      backgroundImage: cs.backgroundImage.slice(0, 220),
      border: `${cs.borderTopWidth} ${cs.borderTopStyle} ${cs.borderTopColor}`,
      boxShadow: cs.boxShadow.slice(0, 200),
      padding: cs.padding,
      boxSizing: cs.boxSizing,
    };
  };
  for (const sel of [
    'html',
    '.app-shell',
    '.glass-card',
    '.glass-card__prism',
    '.glass-card__bevel',
    '.glass-tabbar',
    '.app-tabbar-indicator',
  ]) {
    out.push(pick(sel));
  }
  // 变量最终值
  const rootStyle = getComputedStyle(document.documentElement);
  const vars = {};
  for (const name of [
    '--wenku-paper',
    '--wenku-panel',
    '--wenku-ink',
    '--wenku-outline',
    '--glass-card-bg',
    '--glass-border',
    '--wenku-halo',
  ]) {
    vars[name] = rootStyle.getPropertyValue(name).trim().slice(0, 140);
  }
  // 卡片边缘图层的 inline style
  const edge = document.querySelector('.glass-card__edge');
  const bevel = document.querySelector('.glass-card__bevel');
  return {
    elements: out,
    vars,
    edgeInline: edge ? edge.getAttribute('style')?.slice(0, 700) ?? null : null,
    bevelInline: bevel ? bevel.getAttribute('style')?.slice(0, 700) ?? null : null,
  };
});

console.log(JSON.stringify(report, null, 2));
await browser.close();
