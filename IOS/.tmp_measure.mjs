import { chromium } from '@playwright/test';
const exe = process.env.LOCALAPPDATA + '/ms-playwright/chromium-1248/chrome-win64/chrome.exe';
const browser = await chromium.launch({ executablePath: exe });
const page = await browser.newPage({ viewport: { width: 480, height: 853 }, deviceScaleFactor: 2.25 });
await page.goto('http://127.0.0.1:8080/', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(16000);
const info = await page.evaluate(() => {
  const pick = (sel) => {
    const el = document.querySelector(sel);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    return { sel, x: Math.round(r.x * 2.25), y: Math.round(r.y * 2.25), w: Math.round(r.width * 2.25), h: Math.round(r.height * 2.25),
      fontSize: cs.fontSize, fontWeight: cs.fontWeight, lineHeight: cs.lineHeight };
  };
  return ['.onboarding-skip', '.onboarding-content', '.onboarding-slide', '.onboarding-card', '.onboarding-mascot',
          '.onboarding-title', '.onboarding-desc', '.onboarding-bottom', '.onboarding-dots'].map(pick);
});
await browser.close();
console.log(JSON.stringify(info, null, 1));