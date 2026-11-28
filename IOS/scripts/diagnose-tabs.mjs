/** 诊断：最后一步点「设置」tab 为什么失败（是 disabled / 被遮挡 / 不存在）。 */
import { webkit, devices } from '@playwright/test';

const browser = await webkit.launch();
const context = await browser.newContext({ ...devices['iPhone 14 Pro'] });
const page = await context.newPage();
await page.goto(process.argv[2] ?? 'http://127.0.0.1:4180/', { waitUntil: 'networkidle' });
await page.waitForTimeout(3200);
const skip = page.getByRole('button', { name: '跳过' });
if ((await skip.count()) > 0) {
  await skip.first().click();
  await page.waitForTimeout(2400);
}

const info = await page.evaluate(() => {
  const out = [];
  for (const el of document.querySelectorAll('.app-tabbar-item')) {
    const cs = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    out.push({
      text: (el.textContent ?? '').trim().slice(0, 12),
      disabled: el.hasAttribute('disabled'),
      pointerEvents: cs.pointerEvents,
      visibility: cs.visibility,
      rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
      elementAtCenter: (() => {
        const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
        return hit ? `${hit.tagName}.${String(hit.className).slice(0, 60)}` : null;
      })(),
    });
  }
  return { items: out, count: out.length };
});
console.log(JSON.stringify(info, null, 2));
await browser.close();
