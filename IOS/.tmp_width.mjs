import { chromium } from '@playwright/test';
const exe = process.env.LOCALAPPDATA + '/ms-playwright/chromium-1248/chrome-win64/chrome.exe';
const browser = await chromium.launch({ executablePath: exe });
const page = await browser.newPage({ viewport: { width: 1080, height: 1920 }, deviceScaleFactor: 1 });
await page.goto('http://127.0.0.1:8080/', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(16000);
const skip = page.getByText('跳过', { exact: false }).first();
try { await skip.click({ timeout: 5000 }); } catch {}
await page.waitForTimeout(1500);
// 沿 DOM 向上找收缩容器
const info = await page.evaluate(() => {
  const out = [];
  let el = document.body;
  const walk = (node, depth) => {
    if (depth > 6) return;
    for (const child of node.children) {
      const r = child.getBoundingClientRect();
      const cs = getComputedStyle(child);
      if (r.width > 0 && r.width < window.innerWidth - 20) {
        out.push({ depth, tag: child.tagName, cls: String(child.className).slice(0, 60), w: Math.round(r.width), maxW: cs.maxWidth, margin: cs.marginLeft + '/' + cs.marginRight });
      }
      walk(child, depth + 1);
    }
  };
  walk(document.body, 0);
  return { innerWidth: window.innerWidth, narrowed: out.slice(0, 20) };
});
await browser.close();
console.log(JSON.stringify(info, null, 1));