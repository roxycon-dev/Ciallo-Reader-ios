// 看板视觉自检：主视图 / 会话抽屉 两张截图 + console 错误收集。
import { chromium } from '@playwright/test';

const url = process.argv[2] ?? 'http://127.0.0.1:5661/';
const exe = process.env.LOCALAPPDATA + '\\ms-playwright\\chromium-1248\\chrome-win64\\chrome.exe';
const browser = await chromium.launch({ executablePath: exe });
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));

await page.goto(url, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(5000);
await page.screenshot({ path: 'scripts/panel/.shot-main.png' });

await page.locator('#agents tr[data-label]').first().click();
await page.waitForTimeout(2600);
await page.screenshot({ path: 'scripts/panel/.shot-drawer.png' });

const info = {
  errors,
  mainRows: await page.locator('#agents tr[data-label]').count(),
  drawerEvents: await page.locator('#d-body .ev').count(),
  thinking: await page.locator('.ev.thinking').count(),
  tools: await page.locator('.ev.tool').count(),
  results: await page.locator('.ev.result').count(),
  lanes: await page.locator('.lane').count(),
};
await browser.close();
console.log(JSON.stringify(info, null, 1));
