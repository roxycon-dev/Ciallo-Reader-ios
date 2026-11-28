import { webkit, devices } from '@playwright/test';
import { readFileSync } from 'node:fs';
import path from 'node:path';
const names = ['alice.epub','Ciallo Listening Demo.txt','Ciallo Comic Demo.cbz','Pepper and Carrot - Potion of Flight.cbz'];
const payloads = names.map((n) => ({ name: n, type: n.endsWith('.txt') ? 'text/plain' : n.endsWith('.epub') ? 'application/epub+zip' : 'application/zip', base64: readFileSync(path.resolve('..','.tmp','books',n)).toString('base64') }));
const browser = await webkit.launch();
const context = await browser.newContext({ ...devices['iPhone 14 Pro'] });
const page = await context.newPage();
await page.addInitScript(() => { const c = HTMLInputElement.prototype.click; HTMLInputElement.prototype.click = function (...a) { if (this.type === 'file') window.__lastFileInput = this; return c.apply(this, a); }; });
await page.goto('http://127.0.0.1:5173/', { waitUntil: 'networkidle', timeout: 60000 });
await page.waitForTimeout(3200);
const skip = page.getByRole('button', { name: '跳过' });
if (await skip.count() > 0) { await skip.first().click(); await page.waitForTimeout(2400); }
await page.evaluate(() => { window.__lastFileInput = null; });
const chip = page.getByRole('button', { name: '导入新书' });
if (await chip.count() > 0) await chip.first().click();
for (let i=0;i<60;i++){ if (await page.evaluate(()=>window.__lastFileInput!==null)) break; await page.waitForTimeout(100); }
await page.evaluate(async (files) => {
  const input = window.__lastFileInput; if (!input) return;
  const t = new DataTransfer();
  for (const f of files) { const b = atob(f.base64); const u = new Uint8Array(b.length); for (let i=0;i<b.length;i++) u[i]=b.charCodeAt(i); t.items.add(new File([u], f.name, { type: f.type })); }
  input.files = t.files; input.dispatchEvent(new Event('change', { bubbles: true }));
}, payloads);
await page.waitForTimeout(6000);
const books = await page.evaluate(async () => {
  const mod = await import('/src/ui/state/appStore.ts');
  const st = mod.useAppStore.getState();
  if (!st.libraryReady) await st.loadLibrary();
  return (mod.useAppStore.getState().books ?? []).map((b) => ({ id: b.id, title: b.title, type: b.contentType, path: String(b.filePath ?? '').slice(-30), chapters: b.totalChapters }));
});
console.log(JSON.stringify(books, null, 1));
await browser.close();
