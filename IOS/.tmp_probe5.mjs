import { chromium } from '@playwright/test';
const exe = process.env.LOCALAPPDATA + '/ms-playwright/chromium-1248/chrome-win64/chrome.exe';
const browser = await chromium.launch({ executablePath: exe });
const page = await browser.newPage({ viewport: { width: 480, height: 853 }, deviceScaleFactor: 2.25 });
await page.goto('http://127.0.0.1:8080/', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(16000);
const out = await page.evaluate(() => {
  const real = document.querySelector('.onboarding-title');
  const chain = [];
  let n = real;
  while (n && n !== document.documentElement) {
    const cs = getComputedStyle(n);
    chain.push({ tag: n.tagName, cls: String(n.className).slice(0, 28), zoom: cs.zoom, fontSize: cs.fontSize, transform: cs.transform.slice(0, 40) });
    n = n.parentElement;
  }
  return chain;
});
await browser.close();
console.log(JSON.stringify(out, null, 1));