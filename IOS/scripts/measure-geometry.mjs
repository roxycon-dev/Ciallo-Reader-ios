/**
 * `measure-geometry.mjs` —— 量 iOS 侧关键元素的实际几何（CSS px = pt）与字号，
 * 与 Android 的 dp/sp 逐项对照，输出差值表。
 *
 * Android 侧权威值来自 Kotlin 源码（`SettingsTabScreen.kt` 的 padding / fontSize），
 * 这里只量 iOS，避免「靠截图反推」的误差。
 *
 * 用法：node scripts/measure-geometry.mjs [url]
 */
import { webkit, devices } from '@playwright/test';

const url = process.argv[2] ?? 'http://127.0.0.1:4180/';

const browser = await webkit.launch();
const context = await browser.newContext({ ...devices['iPhone 14 Pro'] });
const page = await context.newPage();
await page.goto(url, { waitUntil: 'networkidle', timeout: 60_000 });
await page.waitForTimeout(3200);
const skip = page.getByRole('button', { name: '跳过' });
if ((await skip.count()) > 0) {
  await skip.first().click();
  await page.waitForTimeout(2400);
}
const items = page.locator('.app-tabbar-item');
const n = await items.count();
for (let i = 0; i < n; i += 1) {
  const t = ((await items.nth(i).textContent()) ?? '').trim();
  if (t.startsWith('设置')) {
    await items.nth(i).click({ force: true });
    break;
  }
}
await page.waitForTimeout(2000);

const data = await page.evaluate(() => {
  const out = {};
  const measure = (sel, label) => {
    const el = document.querySelector(sel);
    if (!el) {
      out[label] = null;
      return;
    }
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    out[label] = {
      w: +r.width.toFixed(1),
      h: +r.height.toFixed(1),
      fontSize: cs.fontSize,
      lineHeight: cs.lineHeight,
      padding: cs.padding,
      marginBottom: cs.marginBottom,
      gap: cs.gap || null,
    };
  };
  measure('.settings-page', 'page');
  measure('.settings-list', 'list');
  measure('.page-header-space', 'headerSpace');
  measure('.page-title', 'pageTitle');
  measure('.page-subtitle', 'pageSubtitle');
  measure('.settings-page .glass-card', 'firstCard');
  measure('.settings-entry-row', 'entryRow');
  measure('.settings-card-title-row__label', 'cardLabel');
  measure('.settings-entry-row__subtitle', 'cardSubtitle');
  measure('.settings-card-icon', 'cardIcon');
  measure('.glass-tabbar', 'tabbar');
  measure('.app-tabbar-item', 'tabItem');
  measure('.app-tabbar-label', 'tabLabel');
  measure('.app-tabbar-icon', 'tabIcon');
  return { viewport: { w: innerWidth, h: innerHeight, dpr: devicePixelRatio }, ...out };
});

console.log(JSON.stringify(data, null, 2));
await browser.close();
