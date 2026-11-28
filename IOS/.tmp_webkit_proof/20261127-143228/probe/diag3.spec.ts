import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { encode } from 'fast-png';

const EPUB = readFileSync('C:/Users/GuanXingRen/Downloads/novel-reader (1)/IOS/parity/fixtures/volume-flight-parity.epub');
const TITLE = '整卷飞行验收';
const SOURCE_HOST = 'wenku8.ywy.moe';
const BOOK_ID = '9001';

test('stacking diagnostics', async ({ page }) => {
  test.setTimeout(150_000);
  const cover = encode({
    width: 240,
    height: 320,
    channels: 4,
    depth: 8,
    data: (() => {
      const data = new Uint8Array(240 * 320 * 4);
      for (let y = 0; y < 320; y += 1) {
        for (let x = 0; x < 240; x += 1) {
          const at = (y * 240 + x) * 4;
          data[at] = x < 120 ? 210 : 40;
          data[at + 1] = 60;
          data[at + 2] = y < 160 ? 40 : 160;
          data[at + 3] = 255;
        }
      }
      return data;
    })(),
  });
  const cors = { 'access-control-allow-origin': '*' };
  const json = (body: unknown) => ({ status: 200, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const book = {
    id: Number(BOOK_ID), title: TITLE, author: 'Ciallo 对拍工坊', coverUrl: '/covers/fixture.png',
    volumeCount: 1, updatedAt: '2026-11-20T00:00:00Z', synopsis: '<p>x</p>', status: 'completed',
    chapterCount: 2, wordCount: 1200, publisher: '对拍工坊', tags: ['验收'], heat: 'S级', epubBytes: EPUB.byteLength,
  };
  await page.route('**/*', async (route) => {
    const raw = route.request().url();
    if (raw.startsWith('data:') || raw.startsWith('blob:') || raw.startsWith('about:')) { await route.continue(); return; }
    const url = new URL(raw);
    if (['localhost', '127.0.0.1'].includes(url.hostname)) { await route.continue(); return; }
    if (url.hostname !== SOURCE_HOST) { await route.fulfill({ status: 204, body: '' }); return; }
    if (url.pathname === '/api/categories') { await route.fulfill(json({ tags: [{ name: '验收' }] })); return; }
    if (url.pathname === '/api/books') { await route.fulfill(json({ pages: 1, total: 1, items: [book] })); return; }
    if (url.pathname === `/api/books/${BOOK_ID}`) { await route.fulfill(json(book)); return; }
    if (url.pathname === '/covers/fixture.png') { await route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'image/png' }, body: Buffer.from(cover) }); return; }
    await route.fulfill({ status: 404, headers: cors, body: '' });
  });

  await page.goto('/');
  await expect(page.getByTestId('onboarding_screen')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('onboarding_skip_button').click();
  await expect(page.locator('.main-shell')).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: '发现', exact: true }).click();
  await expect(page.getByTestId('discover-page')).toBeVisible();
  await page.getByRole('tab', { name: '小说', exact: true }).click();
  await page.getByRole('button', { name: /聚合发现/ }).click();
  await page.getByRole('button', { name: 'Wenku8 Library', exact: true }).click();
  const work = page.getByRole('button', { name: `打开 ${TITLE}`, exact: true });
  await expect(work).toBeVisible({ timeout: 20_000 });
  await work.click();
  await expect(page.locator('.lib-detail__title')).toHaveText(TITLE);
  await expect(page.getByRole('button', { name: '整本下载到书架', exact: true })).toBeVisible({ timeout: 20_000 });

  const probe = async (label: string) =>
    page.evaluate((tag: string) => {
      const btn = Array.from(document.querySelectorAll('.lib-sheet__actions button')).find((b) => (b.textContent ?? '').includes('整本下载到书架'));
      if (!(btn instanceof HTMLElement)) return { tag, hit: '(no button)' };
      const r = btn.getBoundingClientRect();
      const stack = document.elementsFromPoint(r.x + r.width / 2, r.y + r.height / 2)
        .map((el) => `${el.tagName.toLowerCase()}${el.classList.length === 0 ? '' : `.${Array.from(el.classList).join('.')}`}`);
      return { tag, buttonY: +r.y.toFixed(2), hit: stack[0] ?? null, stack: stack.slice(0, 6) };
    }, label);

  await page.waitForTimeout(700);
  console.log('EXP baseline ' + JSON.stringify(await probe('baseline')));

  await page.addStyleTag({ content: '.lib-sheet-backdrop--novel-detail{z-index:9999 !important}' });
  console.log('EXP z9999 ' + JSON.stringify(await probe('z9999')));

  await page.addStyleTag({ content: '.discover-page{position:static !important}' });
  console.log('EXP staticDiscover ' + JSON.stringify(await probe('staticDiscover')));

  await page.addStyleTag({ content: '.app-tabbar-shell{pointer-events:none !important}' });
  console.log('EXP dockPassive ' + JSON.stringify(await probe('dockPassive')));

  const ctx = await page.evaluate(() => {
    const isStacking = (el: Element): boolean => {
      const cs = getComputedStyle(el);
      return (
        cs.position === 'fixed' ||
        cs.position === 'sticky' ||
        cs.transform !== 'none' ||
        cs.filter !== 'none' ||
        cs.backdropFilter !== 'none' ||
        cs.isolation === 'isolate' ||
        (cs.zIndex !== 'auto' && cs.position !== 'static') ||
        cs.opacity !== '1' ||
        cs.contain.includes('paint') ||
        cs.willChange !== 'auto'
      );
    };
    const out: string[] = [];
    for (const sel of ['.discover-page', '.tab-content', '.main-shell', '.app-route', '.app-shell', '.lib-sheet', '.lib-sheet-backdrop']) {
      const el = document.querySelector(sel);
      out.push(`${sel}: stackingContext=${el === null ? 'missing' : String(isStacking(el))}`);
    }
    return out;
  });
  console.log('EXP contexts ' + JSON.stringify(ctx, null, 2));
});
