import { chromium } from '@playwright/test';
import fs from 'node:fs';
const exe = process.env.LOCALAPPDATA + '/ms-playwright/chromium-1248/chrome-win64/chrome.exe';
const browser = await chromium.launch({ executablePath: exe });
// 与 Android 模拟器等价：480x853 dp，density 2.25 → 截图像素 1080x1920
const page = await browser.newPage({ viewport: { width: 480, height: 853 }, deviceScaleFactor: 2.25 });
const out = '.tmp_visual';
const click = async (t, to = 8000) => { const l = page.getByText(t, { exact: true }).last(); try { await l.waitFor({ state: 'visible', timeout: to }); await l.click({ timeout: 5000 }); return true; } catch { return false; } };
await page.goto('http://127.0.0.1:8080/', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(16000);
const skip = page.getByText('跳过', { exact: false }).first();
try { await skip.click({ timeout: 5000 }); } catch {}
await page.waitForTimeout(1800);
const tabs = ['书库','发现','书架','统计','设置'];
const map = { '书库':'library','发现':'discover','书架':'shelf','统计':'stats','设置':'settings' };
const result = {};
for (const tab of tabs) {
  await click(tab);
  await page.waitForTimeout(2200);
  const text = (await page.locator('body').innerText()).replace(/\s+/g, ' ').trim();
  fs.writeFileSync(`${out}/ios-dp-${map[tab]}.txt`, text, 'utf8');
  await page.screenshot({ path: `${out}/ios-dp-${map[tab]}.png` });
  result[tab] = text.slice(0, 260);
}
await browser.close();
console.log(JSON.stringify(result, null, 1));