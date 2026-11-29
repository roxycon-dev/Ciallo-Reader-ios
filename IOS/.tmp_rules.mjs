import { chromium } from '@playwright/test';
const exe = process.env.LOCALAPPDATA + '/ms-playwright/chromium-1248/chrome-win64/chrome.exe';
const browser = await chromium.launch({ executablePath: exe });
const page = await browser.newPage({ viewport: { width: 480, height: 853 }, deviceScaleFactor: 2.25 });
await page.goto('http://127.0.0.1:8080/', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(16000);
const out = await page.evaluate(() => {
  const el = document.querySelector('.onboarding-title');
  const rules = [];
  for (const sheet of document.styleSheets) {
    let list;
    try { list = sheet.cssRules; } catch { continue; }
    for (const rule of list) {
      if (!rule.selectorText) continue;
      if (!rule.selectorText.includes('onboarding-title')) continue;
      rules.push({ sel: rule.selectorText, css: rule.style.cssText.slice(0, 200) });
    }
  }
  const root = getComputedStyle(document.documentElement);
  return {
    rules,
    vars: {
      size: root.getPropertyValue('--type-headline-small-size'),
      line: root.getPropertyValue('--type-headline-small-line'),
      weight: root.getPropertyValue('--type-headline-small-weight'),
      bodyMedium: root.getPropertyValue('--type-body-medium-size'),
    },
    computed: { fontSize: getComputedStyle(el).fontSize, lineHeight: getComputedStyle(el).lineHeight, fontWeight: getComputedStyle(el).fontWeight },
    zoom: getComputedStyle(document.documentElement).fontSize,
  };
});
await browser.close();
console.log(JSON.stringify(out, null, 1));