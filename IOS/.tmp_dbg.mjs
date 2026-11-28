import { webkit, devices } from '@playwright/test';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const name = 'Ciallo Listening Demo.txt';
const payload = { name, type: 'text/plain', base64: readFileSync(path.resolve('..','.tmp','books',name)).toString('base64') };
const browser = await webkit.launch();
const context = await browser.newContext({ ...devices['iPhone 14 Pro'] });
const page = await context.newPage();
const logs = [];
page.on('pageerror', (e) => logs.push('pageerror: ' + e.message));
page.on('console', (m) => logs.push(`console.${m.type()}: ${m.text().slice(0,200)}`));
await page.addInitScript(() => { const c = HTMLInputElement.prototype.click; HTMLInputElement.prototype.click = function (...a) { if (this.type === 'file') window.__lastFileInput = this; return c.apply(this, a); }; });
await page.goto('http://127.0.0.1:5173/', { waitUntil: 'networkidle', timeout: 60000 });
await page.waitForTimeout(3500);
const skip = page.getByRole('button', { name: '跳过' });
if (await skip.count() > 0) { await skip.first().click(); await page.waitForTimeout(2500); }
// 找到并点击入口
const empty = page.locator('.hp-empty__import');
const chip = page.getByRole('button', { name: '导入新书' });
console.log('empty count', await empty.count(), 'chip count', await chip.count());
if (await empty.count() > 0) await empty.first().click();
else if (await chip.count() > 0) await chip.first().click();
for (let i=0;i<60;i++){ if (await page.evaluate(()=>window.__lastFileInput!==null)) break; await page.waitForTimeout(100); }
const hasInput = await page.evaluate(() => window.__lastFileInput !== null);
console.log('hasInput', hasInput);
const result = await page.evaluate(async (f) => {
  const input = window.__lastFileInput; if (!input) return { ok: false, why: 'no input' };
  const t = new DataTransfer();
  const b = atob(f.base64); const u = new Uint8Array(b.length); for (let i=0;i<b.length;i++) u[i]=b.charCodeAt(i);
  t.items.add(new File([u], f.name, { type: f.type }));
  input.files = t.files;
  const before = Date.now();
  input.dispatchEvent(new Event('change', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 6000));
  const mod = await import('/src/ui/state/appStore.ts');
  const st = mod.useAppStore.getState();
  if (!st.libraryReady) await st.loadLibrary();
  const books = mod.useAppStore.getState().books ?? [];
  return { ok: true, waitedMs: Date.now() - before, books: books.map((x) => x.title), libraryReady: mod.useAppStore.getState().libraryReady };
}, payload);
console.log(JSON.stringify(result, null, 1));
console.log('logs:', JSON.stringify(logs.slice(0, 12), null, 1));
await browser.close();
