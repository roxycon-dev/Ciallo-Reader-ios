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
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') logs.push(`${m.type()}: ${m.text().slice(0,180)}`); });
await page.addInitScript(() => { const c = HTMLInputElement.prototype.click; HTMLInputElement.prototype.click = function (...a) { if (this.type === 'file') window.__lastFileInput = this; return c.apply(this, a); }; });
await page.goto('http://127.0.0.1:5173/', { waitUntil: 'networkidle', timeout: 60000 });
await page.waitForTimeout(3500);
const skip = page.getByRole('button', { name: '跳过' });
if (await skip.count() > 0) { await skip.first().click(); await page.waitForTimeout(2500); }
let entry = null;
const empty = page.locator('.hp-empty__import');
for (let i=0;i<100 && entry===null;i++){ if (await empty.count()>0) entry = empty.first(); else await page.waitForTimeout(100); }
console.log('entry found', entry !== null);
await entry.click();
for (let i=0;i<80;i++){ if (await page.evaluate(()=>window.__lastFileInput!==null)) break; await page.waitForTimeout(100); }
console.log('input present', await page.evaluate(()=>window.__lastFileInput!==null));
const r = await page.evaluate(async (f) => {
  const input = window.__lastFileInput;
  const t = new DataTransfer();
  const b = atob(f.base64); const u = new Uint8Array(b.length); for (let i=0;i<b.length;i++) u[i]=b.charCodeAt(i);
  t.items.add(new File([u], f.name, { type: f.type }));
  input.files = t.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
  await new Promise((res) => setTimeout(res, 8000));
  const mod = await import('/src/ui/state/appStore.ts');
  const s = mod.useAppStore.getState();
  if (!s.libraryReady) await s.loadLibrary();
  const after = mod.useAppStore.getState();
  return { count: (after.books ?? []).length, titles: (after.books ?? []).map((x)=>x.title), toast: (document.body.textContent ?? '').slice(0, 200) };
}, payload);
console.log(JSON.stringify(r, null, 1));
console.log('logs:', JSON.stringify(logs.slice(0, 10), null, 1));
await browser.close();
