/**
 * `shot-settings.mjs` —— 只截设置页一张，并把关键像素打出来。
 * 用来排除「capture-parity 的导航状态与预期不符」这种假象。
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { webkit, devices } from '@playwright/test';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const url = process.argv[2] ?? 'http://127.0.0.1:4180/';
const out = path.join(root, 'docs', 'UI_PARITY', 'ios-settings.png');

const browser = await webkit.launch();
const context = await browser.newContext({ ...devices['iPhone 14 Pro'] });
const page = await context.newPage();
await page.goto(url, { waitUntil: 'networkidle', timeout: 60_000 });
await page.waitForTimeout(3000);

const skip = page.getByRole('button', { name: '跳过' });
if ((await skip.count()) > 0) {
  await skip.first().click();
  await page.waitForTimeout(2000);
}
const tab = page.getByRole('button', { name: '设置' }).first();
if ((await tab.count()) > 0) {
  await tab.click();
  await page.waitForTimeout(2000);
}

await page.screenshot({ path: out });

const info = await page.evaluate(() => {
  const card = document.querySelector('.glass-card');
  const rect = card?.getBoundingClientRect();
  return {
    route: document.body.dataset.route ?? null,
    cardRect: rect ? { x: rect.x, y: rect.y, w: rect.width, h: rect.height } : null,
    cardBg: card ? getComputedStyle(card).backgroundColor : null,
    cards: document.querySelectorAll('.glass-card').length,
  };
});
console.log(JSON.stringify(info, null, 2));
console.log('shot →', out);
await browser.close();
