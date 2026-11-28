import { readFileSync, writeFileSync } from 'node:fs';
const script = `
import { webkit, devices } from '@playwright/test';
const browser = await webkit.launch();
const context = await browser.newContext({ ...devices['iPhone 14 Pro'] });
const page = await context.newPage();
await page.goto('http://127.0.0.1:5173/', { waitUntil: 'networkidle', timeout: 60000 });
await page.waitForTimeout(3200);
const skip = page.getByRole('button', { name: '跳过' });
if (await skip.count() > 0) { await skip.first().click(); await page.waitForTimeout(2000); }
const data = await page.evaluate(async () => {
  const mod = await import('/src/ui/state/appStore.ts');
  mod.useAppStore.getState().setTab('discover');
  await new Promise((r) => setTimeout(r, 1200));
  const out = [];
  let el = document.elementFromPoint(window.innerWidth * 0.5, window.innerHeight * 0.5);
  while (el) {
    const cs = getComputedStyle(el);
    out.push({
      tag: el.tagName,
      cls: String(el.className).slice(0, 50),
      bg: cs.backgroundColor,
      bgImage: cs.backgroundImage.slice(0, 90),
      opacity: cs.opacity,
      zIndex: cs.zIndex,
      position: cs.position,
    });
    el = el.parentElement;
  }
  return { out, halo: getComputedStyle(document.documentElement).getPropertyValue('--wenku-halo').trim().slice(0, 80) };
});
console.log(JSON.stringify(data, null, 1));
await browser.close();
`;
writeFileSync('.tmp_probe_bg.mjs', script, 'utf8');
