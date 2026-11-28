/**
 * probe-listening-geometry.mjs —— 取听书面板的真实几何与堆叠上下文。
 * 用法：node scripts/probe-listening-geometry.mjs http://127.0.0.1:5173/
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { webkit, devices } from '@playwright/test';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const baseUrl = process.argv[2] ?? 'http://127.0.0.1:5173/';

const SEED = [
  path.resolve(root, '..', '.tmp', 'books', 'Ciallo Listening Demo.txt'),
].filter((p) => fs.existsSync(p));
if (SEED.length === 0) { console.error('MISS 样书'); process.exit(1); }
const payloads = SEED.map((p) => ({
  name: path.basename(p),
  type: 'text/plain',
  base64: fs.readFileSync(p).toString('base64'),
}));

const browser = await webkit.launch();
const context = await browser.newContext({ ...devices['iPhone 14 Pro'] });
const page = await context.newPage();
page.on('pageerror', (e) => console.log('pageerror:', e.message));

await page.addInitScript(() => {
  const originalClick = HTMLInputElement.prototype.click;
  HTMLInputElement.prototype.click = function patchedClick(...args) {
    if (this.type === 'file') window.__lastFileInput = this;
    return originalClick.apply(this, args);
  };
});

await page.goto(baseUrl, { waitUntil: 'networkidle', timeout: 60000 });
await page.waitForTimeout(3200);
const skip = page.getByRole('button', { name: '跳过' });
if ((await skip.count()) > 0) { await skip.first().click(); await page.waitForTimeout(2400); }

async function importOnce() {
  await page.evaluate(() => { window.__lastFileInput = null; });
  const emptyImport = page.locator('.hp-empty__import');
  const chipImport = page.getByRole('button', { name: '导入新书' });
  if ((await emptyImport.count()) > 0) await emptyImport.first().click();
  else if ((await chipImport.count()) > 0) await chipImport.first().click();
  else throw new Error('未找到导入入口');
  for (let i = 0; i < 60; i += 1) {
    if (await page.evaluate(() => window.__lastFileInput !== null)) break;
    await page.waitForTimeout(100);
  }
  await page.evaluate(async (files) => {
    const input = window.__lastFileInput;
    const transfer = new DataTransfer();
    for (const file of files) {
      const binary = atob(file.base64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
      transfer.items.add(new File([bytes], file.name, { type: file.type }));
    }
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }, payloads);
  await page.waitForTimeout(4500);
}
await importOnce();

const nav = await page.evaluate(async () => {
  const mod = await import('/src/ui/state/appStore.ts');
  const store = mod.useAppStore;
  if (!store.getState().libraryReady) await store.getState().loadLibrary();
  const books = store.getState().books ?? [];
  const pick = books.find((b) => String(b.title ?? '') === 'Ciallo Listening Demo') ?? books[0];
  if (!pick) return { ok: false, books: books.map((b) => b.title) };
  store.getState().setCurrentBookId(pick.id);
  store.getState().setRoute('reader');
  return { ok: true, title: pick.title };
});
console.log('nav:', JSON.stringify(nav));
await page.waitForTimeout(4200);

// 唤出 chrome（听书按钮在顶栏）
const vp = page.viewportSize();
await page.mouse.click(vp.width / 2, vp.height / 2);
await page.waitForTimeout(1400);

const opened = await page.evaluate(() => {
  for (const el of document.querySelectorAll('button, [role="button"]')) {
    const label = (el.getAttribute('aria-label') ?? el.textContent ?? '').trim();
    if (label === '听书' || label === '听书模式') { el.click(); return label; }
  }
  return null;
});
console.log('listening button:', opened);
await page.waitForTimeout(2000);
await page.screenshot({ path: path.join(root, '.tmp', 'probe-listening.png') });

const dump = await page.evaluate(() => {
  const rect = (el) => {
    if (el === null) return null;
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    return {
      cls: el.className.toString().slice(0, 60),
      x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height),
      position: cs.position, zIndex: cs.zIndex, inset: `${cs.top}/${cs.right}/${cs.bottom}/${cs.left}`,
      background: cs.backgroundColor, transform: cs.transform, animation: cs.animationName,
      overflow: cs.overflow,
    };
  };
  const chain = (el) => {
    const out = [];
    let cur = el;
    while (cur && cur !== document.documentElement) {
      const cs = getComputedStyle(cur);
      out.push({
        tag: cur.tagName, cls: cur.className.toString().slice(0, 48),
        position: cs.position, zIndex: cs.zIndex, transform: cs.transform,
        filter: cs.filter, willChange: cs.willChange, contain: cs.contain,
        backdropFilter: cs.backdropFilter, animationName: cs.animationName,
        animationFillMode: cs.animationFillMode,
      });
      cur = cur.parentElement;
    }
    return out;
  };
  const h = window.innerHeight;
  const at = (frac) => {
    const el = document.elementFromPoint(window.innerWidth / 2, Math.round(h * frac));
    if (el === null) return null;
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    return {
      y: Math.round(h * frac), tag: el.tagName, cls: el.className.toString().slice(0, 56),
      bg: cs.backgroundColor, rectY: Math.round(r.y), rectH: Math.round(r.height),
    };
  };
  const layer = document.querySelector('.wenku-sheet-layer');
  const panel = document.querySelector('.wenku-sheet');
  const scrim = document.querySelector('.wenku-sheet__scrim');
  const topbar = document.querySelector('.rd-topbar');
  return {
    viewport: { w: window.innerWidth, h: window.innerHeight, dpr: window.devicePixelRatio },
    layer: rect(layer), panel: rect(panel), scrim: rect(scrim), topbar: rect(topbar),
    layerChain: chain(layer), topbarChain: chain(topbar),
    probes: [0.03, 0.06, 0.10, 0.50, 0.90, 0.96].map(at),
    safeTop: getComputedStyle(document.documentElement).getPropertyValue('--safe-top'),
    safeBottom: getComputedStyle(document.documentElement).getPropertyValue('--safe-bottom'),
    htmlHeight: document.documentElement.getBoundingClientRect().height,
    bodyHeight: document.body.getBoundingClientRect().height,
  };
});
console.log(JSON.stringify(dump, null, 2));
await browser.close();
