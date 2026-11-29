import { chromium } from '@playwright/test';
const exe = process.env.LOCALAPPDATA + '/ms-playwright/chromium-1248/chrome-win64/chrome.exe';
const browser = await chromium.launch({ executablePath: exe });
// 与 Android 模拟器同尺寸：1080x1920，DPR 1
const page = await browser.newPage({ viewport: { width: 1080, height: 1920 }, deviceScaleFactor: 1 });
const out = '.tmp_visual';
const click = async (t, to = 9000) => { const l = page.getByText(t, { exact: false }).first(); try { await l.waitFor({ state: 'visible', timeout: to }); await l.click({ timeout: 5000 }); return true; } catch { return false; } };
await page.goto('http://127.0.0.1:8080/', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(16000);
await click('跳过'); await page.waitForTimeout(1500);
// 点底部「书架」
await click('书架'); await page.waitForTimeout(2500);
const text = (await page.locator('body').innerText()).slice(0, 2500);
await page.screenshot({ path: `${out}/ios-02-shelf.png`, fullPage: false });
await browser.close();
console.log(JSON.stringify({ text: text.replace(/\s+/g, ' ').slice(0, 900) }, null, 1));