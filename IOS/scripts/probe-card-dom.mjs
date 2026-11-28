/** 打印设置页第一张卡的实际 DOM 与所有影响 padding ��规则。 */
import { webkit, devices } from '@playwright/test';

const browser = await webkit.launch();
const context = await browser.newContext({ ...devices['iPhone 14 Pro'] });
const page = await context.newPage();
await page.goto('http://127.0.0.1:4180/', { waitUntil: 'networkidle' });
await page.waitForTimeout(3200);
const skip = page.getByRole('button', { name: '跳过' });
if ((await skip.count()) > 0) {
  await skip.first().click();
  await page.waitForTimeout(2400);
}
const items = page.locator('.app-tabbar-item');
for (let i = 0; i < (await items.count()); i += 1) {
  if (((await items.nth(i).textContent()) ?? '').trim().startsWith('设置')) {
    await items.nth(i).click({ force: true });
    break;
  }
}
await page.waitForTimeout(2000);

const info = await page.evaluate(() => {
  const cards = [...document.querySelectorAll('.settings-page .glass-card')].slice(0, 3);
  return cards.map((el) => {
    const cs = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    return {
      cls: el.className,
      inlineStyle: el.getAttribute('style'),
      h: Math.round(r.height),
      padding: cs.padding,
      radius: cs.borderRadius,
      childCount: el.children.length,
      firstChildTag: el.children[0]?.tagName,
      firstChildCls: el.children[0]?.className,
      // 页头卡的内部 padding 常来自外层 wrapper
      parentCls: el.parentElement?.className,
      parentPadding: el.parentElement ? getComputedStyle(el.parentElement).padding : null,
    };
  });
});
console.log(JSON.stringify(info, null, 2));
await browser.close();
