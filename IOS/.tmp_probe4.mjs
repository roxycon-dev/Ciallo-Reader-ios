import { chromium } from '@playwright/test';
const exe = process.env.LOCALAPPDATA + '/ms-playwright/chromium-1248/chrome-win64/chrome.exe';
const browser = await chromium.launch({ executablePath: exe });
const page = await browser.newPage({ viewport: { width: 480, height: 853 }, deviceScaleFactor: 2.25 });
await page.goto('http://127.0.0.1:8080/', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(16000);
const out = await page.evaluate(() => {
  const real = document.querySelector('.onboarding-title');
  const clone = document.createElement('h2');
  clone.className = 'onboarding-title';
  clone.textContent = '欢迎来到 Ciallo Reader';
  document.body.appendChild(clone);
  const cloneSize = getComputedStyle(clone).fontSize;
  // 在同样位置（parent 里）再建一个
  const inPlace = document.createElement('h2');
  inPlace.className = 'onboarding-title';
  inPlace.textContent = 'x';
  real.parentElement.appendChild(inPlace);
  const inPlaceSize = getComputedStyle(inPlace).fontSize;
  // 读 real 的 font-size 属性级联：用 CSS.supports 探测 var 是否能用于 font-size
  const varOk = CSS.supports('font-size', 'var(--type-headline-small-size)');
  // 直接把 var 展开成一个显式规则注入，看是否还偏大
  const style = document.createElement('style');
  style.textContent = '.onboarding-title { font-size: 18px !important; }';
  document.head.appendChild(style);
  const afterImportant = getComputedStyle(real).fontSize;
  clone.remove(); inPlace.remove();
  return { realSize: getComputedStyle(real).fontSize, cloneSize, inPlaceSize, varOk, afterImportant };
});
await browser.close();
console.log(JSON.stringify(out, null, 1));