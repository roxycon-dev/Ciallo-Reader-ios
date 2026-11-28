// 看板自检：用 Playwright 真开一次页面，收集 console 错误与关键 DOM 文本。
// 只读页面，不改仓库。
import { chromium } from '@playwright/test';

const url = process.argv[2] ?? 'http://127.0.0.1:5661/';
const browser = await chromium.launch({ executablePath: process.env.LOCALAPPDATA + '\\ms-playwright\\chromium-1248\\chrome-win64\\chrome.exe' });
const page = await browser.newPage({ viewport: { width: 1440, height: 980 } });
const errors = [];
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(m.text());
});
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));

await page.goto(url, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(5200);

const read = async (sel) => (await page.locator(sel).first().textContent())?.trim() ?? '';
const snap = {
  pct: await read('#pct'),
  port: await read('#n-port'),
  gap: await read('#n-gap'),
  total: await read('#n-total'),
  files: await read('#c-files'),
  missing: await read('#c-missing'),
  running: await read('#c-running'),
  anchors: await read('#c-anchors'),
  livedot: await page.locator('#livedot').getAttribute('class'),
  lanes: await page.locator('.lane').count(),
  agentRows: await page.locator('#agents tr[data-label]').count(),
  gapRows: await page.locator('.gap-row').count(),
  firstAgent: await read('#agents tr[data-label] td:nth-child(3)'),
  sparkline: (await read('#sparkline')).slice(0, 120),
};

// 点第一行 → 会话抽屉应当出现会话事件
await page.locator('#agents tr[data-label]').first().click();
await page.waitForTimeout(2500);
snap.drawerOpen = await page.locator('#drawer').getAttribute('class');
snap.drawerTitle = await read('#d-title');
snap.drawerEvents = await page.locator('#d-body .ev').count();
snap.drawerStep = await read('#d-body .stepmark');
snap.drawerFooter = (await read('#d-footer')).slice(0, 140);

// 点一个缺口行 → 缺口弹层
await page.keyboard.press('Escape');
await page.waitForTimeout(300);
await page.locator('.gap-row').first().click();
await page.waitForTimeout(1200);
snap.gapModal = await page.locator('#gapmodal').getAttribute('class');
snap.gapDecls = await page.locator('#g-body .decl').count();

await page.screenshot({ path: 'scripts/panel/.selfcheck.png', fullPage: false });
await browser.close();

console.log(JSON.stringify({ snap, errors }, null, 1));
