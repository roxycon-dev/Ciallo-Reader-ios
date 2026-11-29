import { chromium } from '@playwright/test';
const exe = process.env.LOCALAPPDATA + '/ms-playwright/chromium-1248/chrome-win64/chrome.exe';
const browser = await chromium.launch({ executablePath: exe });
const page = await browser.newPage({ viewport: { width: 480, height: 853 }, deviceScaleFactor: 2.25 });
await page.goto('http://127.0.0.1:8080/', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(16000);
const out = await page.evaluate(() => {
  const el = document.querySelector('.onboarding-title');
  const before = getComputedStyle(el).fontSize;
  el.style.fontSize = '18px';
  const afterInline = getComputedStyle(el).fontSize;
  el.style.fontSize = '';
  // 祖先链上 --type-headline-small-size 的值
  const chain = [];
  let n = el;
  while (n && n !== document.documentElement) {
    const v = getComputedStyle(n).getPropertyValue('--type-headline-small-size');
    chain.push({ tag: n.tagName, cls: String(n.className).slice(0, 30), v });
    n = n.parentElement;
  }
  // 新建一个 div 测 18px
  const probe = document.createElement('div');
  probe.textContent = '测试';
  probe.style.fontSize = '18px';
  document.body.appendChild(probe);
  const probeSize = getComputedStyle(probe).fontSize;
  probe.remove();
  return { before, afterInline, probeSize, chain: chain.slice(0, 8), rootVar: getComputedStyle(document.documentElement).getPropertyValue('--type-headline-small-size') };
});
await browser.close();
console.log(JSON.stringify(out, null, 1));