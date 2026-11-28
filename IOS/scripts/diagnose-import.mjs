/** 诊断：点「导入新书」后到底发生了什么（input 是否创建、有无异常）。 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { webkit, devices } from '@playwright/test';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const browser = await webkit.launch();
const context = await browser.newContext({ ...devices['iPhone 14 Pro'] });
const page = await context.newPage();

const logs = [];
page.on('pageerror', (e) => logs.push(`pageerror: ${e.message}`));
page.on('console', (m) => logs.push(`${m.type()}: ${m.text().slice(0, 200)}`));

await page.addInitScript(() => {
  const original = Document.prototype.createElement;
  Document.prototype.createElement = function patched(tagName, options) {
    const el = original.call(this, tagName, options);
    if (String(tagName).toLowerCase() === 'input' && el.type === 'file') {
      window.__inputCount = (window.__inputCount ?? 0) + 1;
      window.__lastFileInput = el;
    }
    return el;
  };
});

await page.goto('http://127.0.0.1:4180/', { waitUntil: 'networkidle' });
await page.waitForTimeout(3400);
const skip = page.getByRole('button', { name: '跳过' });
if ((await skip.count()) > 0) {
  await skip.first().click();
  await page.waitForTimeout(2400);
}

const before = await page.evaluate(() => ({
  inputs: window.__inputCount ?? 0,
  buttons: [...document.querySelectorAll('button')].map((b) => (b.textContent ?? '').trim()).filter(Boolean).slice(0, 40),
  hasImportButton: [...document.querySelectorAll('button')].some((b) => (b.textContent ?? '').includes('导入新书')),
  importTextNodes: [...document.querySelectorAll('*')]
    .filter((el) => el.children.length === 0 && (el.textContent ?? '').includes('导入本地'))
    .map((el) => `${el.tagName}.${el.className}`)
    .slice(0, 5),
}));
console.log('BEFORE', JSON.stringify(before, null, 2));

// 尝试点「导入新书」
const trigger = page.getByRole('button', { name: '导入新书' });
console.log('trigger count:', await trigger.count());
if ((await trigger.count()) > 0) {
  await trigger.first().click();
  await page.waitForTimeout(2500);
}
const after = await page.evaluate(() => ({ inputs: window.__inputCount ?? 0, has: window.__lastFileInput !== null }));
console.log('AFTER', JSON.stringify(after));
console.log('LOGS', JSON.stringify(logs.slice(-12), null, 2));
await page.screenshot({ path: path.join(root, '.tmp', 'seed-diagnose.png') });
await browser.close();
