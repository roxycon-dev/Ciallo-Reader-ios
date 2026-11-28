import { webkit, devices } from '@playwright/test';
import { readFileSync } from 'node:fs';
import path from 'node:path';
const payloads = [
  ['alice.epub', 'application/epub+zip'],
  ['Ciallo Listening Demo.txt', 'text/plain'],
  ['Ciallo Comic Demo.cbz', 'application/zip'],
].map(([name, type]) => ({ name, type, base64: readFileSync(path.resolve('..', '.tmp', 'books', name)).toString('base64') }));
const browser = await webkit.launch();
const context = await browser.newContext({ ...devices['iPhone 14 Pro'] });
const page = await context.newPage();
await page.addInitScript(() => {
  const c = HTMLInputElement.prototype.click;
  HTMLInputElement.prototype.click = function (...a) { if (this.type === 'file') window.__lastFileInput = this; return c.apply(this, a); };
});
await page.goto('http://127.0.0.1:5173/', { waitUntil: 'networkidle', timeout: 60000 });
await page.waitForTimeout(3200);
const skip = page.getByRole('button', { name: '跳过' });
if (await skip.count() > 0) { await skip.first().click(); await page.waitForTimeout(2400); }
const hasBooks = await page.evaluate(async () => {
  const mod = await import('/src/ui/state/appStore.ts');
  const st = mod.useAppStore.getState();
  if (!st.libraryReady) await st.loadLibrary();
  return (mod.useAppStore.getState().books ?? []).length;
});
console.log('existing books:', hasBooks);
await page.evaluate(() => { window.__lastFileInput = null; });
if (hasBooks === 0) {
  const chip = page.getByRole('button', { name: '导入新书' });
  if (await chip.count() > 0) await chip.first().click();
}
for (let i = 0; i < 60; i++) { if (await page.evaluate(() => window.__lastFileInput !== null)) break; await page.waitForTimeout(100); }
await page.evaluate(async (files) => {
  const input = window.__lastFileInput; const t = new DataTransfer();
  for (const f of files) { const b = atob(f.base64); const u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); t.items.add(new File([u], f.name, { type: f.type })); }
  if (!input) return;
  input.files = t.files; input.dispatchEvent(new Event('change', { bubbles: true }));
}, payloads);
await page.waitForTimeout(5000);
const geo = await page.evaluate(() => {
  const h = window.innerHeight, w = window.innerWidth;
  const pick = (sel) => { const el = document.querySelector(sel); if (!el) return null; const r = el.getBoundingClientRect(); return { top: +(r.top / h * 100).toFixed(2), bottom: +(r.bottom / h * 100).toFixed(2), left: +(r.left / w * 100).toFixed(2), height: +r.height.toFixed(1) }; };
  return {
    viewport: { w, h },
    page: pick('.home-page'),
    headerCard: pick('.home-page > *:first-child'),
    hero: pick('.home-hero'),
    heroTitle: pick('.home-hero__title'),
    heroCard: pick('.home-hero__card'),
    section: pick('.home-shelf'),
    tabbar: pick('.glass-tabbar'),
    allTopLevel: [...document.querySelector('.home-page')?.children ?? []].slice(0, 12).map((el) => { const r = el.getBoundingClientRect(); return { cls: String(el.className).slice(0, 44), top: +(r.top / h * 100).toFixed(2), h: +r.height.toFixed(1) }; }),
  };
});
console.log(JSON.stringify(geo, null, 1));
await browser.close();
