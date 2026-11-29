import { chromium } from '@playwright/test';
const exe = process.env.LOCALAPPDATA + '/ms-playwright/chromium-1248/chrome-win64/chrome.exe';
const browser = await chromium.launch({ executablePath: exe });
const page = await browser.newPage({ viewport: { width: 480, height: 853 }, deviceScaleFactor: 2.25 });
await page.goto('http://127.0.0.1:8080/', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(16000);
const out = await page.evaluate(() => {
  const real = document.querySelector('.onboarding-title');
  const anims = real.getAnimations().map((a) => ({ type: a.constructor.name, name: a.animationName || a.transitionProperty, state: a.playState }));
  const parentAnims = (real.parentElement?.getAnimations() ?? []).map((a) => a.animationName || a.transitionProperty);
  const cs = getComputedStyle(real);
  return { anims, parentAnims, fontSize: cs.fontSize, animationName: cs.animationName, transition: cs.transitionProperty };
});
await browser.close();
console.log(JSON.stringify(out, null, 1));