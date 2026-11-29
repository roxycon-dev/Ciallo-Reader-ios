import { chromium } from '@playwright/test';
import fs from 'node:fs';
const exe = process.env.LOCALAPPDATA + '/ms-playwright/chromium-1248/chrome-win64/chrome.exe';
const browser = await chromium.launch({ executablePath: exe });
const page = await browser.newPage({ viewport: { width: 1080, height: 1920 }, deviceScaleFactor: 1 });
const out = '.tmp_visual';
const click = async (t, to = 8000) => { const l = page.getByText(t, { exact: true }).last(); try { await l.waitFor({ state: 'visible', timeout: to }); await l.click({ timeout: 5000 }); return true; } catch { return false; } };
await page.goto('http://127.0.0.1:8080/', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(16000);
// onboarding: 跳过
const skip = page.getByText('跳过', { exact: false }).first();
try { await skip.click({ timeout: 5000 }); } catch {}
await page.waitForTimeout(1800);
const tabs = ['书库','发现','书架','统计','设置'];
const map = { '书库':'library', '发现':'discover', '书架':'shelf', '统计':'stats', '设置':'settings' };
const result = {};
for (const tab of tabs) {
  await click(tab);
  await page.waitForTimeout(2200);
  const text = (await page.locator('body').innerText()).replace(/\s+/g, ' ').trim();
  fs.writeFileSync(`${out}/ios-tab-${map[tab]}.txt`, text, 'utf8');
  await page.screenshot({ path: `${out}/ios-tab-${map[tab]}.png` });
  result[tab] = text.slice(0, 320);
}
await browser.close();
console.log(JSON.stringify(result, null, 1));