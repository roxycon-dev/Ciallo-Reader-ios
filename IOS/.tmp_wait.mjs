import { webkit, devices } from '@playwright/test';
const browser = await webkit.launch();
const context = await browser.newContext({ ...devices['iPhone 14 Pro'] });
const page = await context.newPage();
await page.goto('http://127.0.0.1:5173/', { waitUntil: 'networkidle', timeout: 60000 });
await page.waitForTimeout(3500);
const skip = page.getByRole('button', { name: '跳过' });
if (await skip.count() > 0) { await skip.first().click(); await page.waitForTimeout(2500); }
// 等空态入口出现（最多 10s）
let found = false;
for (let i = 0; i < 100; i += 1) {
  const c = await page.locator('.hp-empty__import').count();
  if (c > 0) { found = true; break; }
  await page.waitForTimeout(100);
}
console.log('empty import found after wait:', found);
const classes = await page.evaluate(() => {
  const out = [];
  for (const el of document.querySelectorAll('button, [role="button"], a')) {
    const t = (el.textContent ?? '').trim().slice(0, 26);
    if (t) out.push({ t, cls: String(el.className).slice(0, 40) });
  }
  return out.slice(0, 20);
});
console.log(JSON.stringify(classes, null, 1));
await browser.close();
