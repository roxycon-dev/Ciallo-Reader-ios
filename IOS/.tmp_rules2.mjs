import { chromium } from '@playwright/test';
const exe = process.env.LOCALAPPDATA + '/ms-playwright/chromium-1248/chrome-win64/chrome.exe';
const browser = await chromium.launch({ executablePath: exe });
const page = await browser.newPage({ viewport: { width: 480, height: 853 }, deviceScaleFactor: 2.25 });
await page.goto('http://127.0.0.1:8080/', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(16000);
const out = await page.evaluate(() => {
  const el = document.querySelector('.onboarding-title');
  const hits = [];
  const walk = (rules, media) => {
    for (const rule of rules) {
      if (rule.cssRules) { walk(rule.cssRules, rule.conditionText || media); continue; }
      if (!rule.selectorText) continue;
      let m = false;
      try { m = el.matches(rule.selectorText); } catch { continue; }
      if (!m) continue;
      const fs = rule.style?.fontSize;
      if (fs) hits.push({ sel: rule.selectorText, fontSize: fs, media, css: rule.style.cssText.slice(0, 120) });
    }
  };
  for (const sheet of document.styleSheets) {
    let list; try { list = sheet.cssRules; } catch { continue; }
    walk(list, undefined);
  }
  return { tag: el.tagName, hits, inline: el.getAttribute('style') };
});
await browser.close();
console.log(JSON.stringify(out, null, 1));