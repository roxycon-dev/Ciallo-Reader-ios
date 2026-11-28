import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { encode } from 'fast-png';

const EPUB = readFileSync('C:/Users/GuanXingRen/Downloads/novel-reader (1)/IOS/parity/fixtures/volume-flight-parity.epub');
const TITLE = '整卷飞行验收';
const SOURCE_HOST = 'wenku8.ywy.moe';
const BOOK_ID = '9001';

test('stacking mechanism matrix', async ({ page }) => {
  test.setTimeout(150_000);
  const cover = encode({
    width: 240, height: 320, channels: 4, depth: 8,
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
  await page.waitForTimeout(600);

  const probe = async (label: string) =>
    page.evaluate((tag: string) => {
      const btn = Array.from(document.querySelectorAll('.lib-sheet__actions button')).find((b) => (b.textContent ?? '').includes('整本下载到书架'));
      const dock = document.querySelector('.app-tabbar-shell');
      const backdrop = document.querySelector('.lib-sheet-backdrop');
      const r = btn instanceof HTMLElement ? btn.getBoundingClientRect() : null;
      const stack = r === null ? [] : document.elementsFromPoint(r.x + r.width / 2, r.y + r.height / 2)
        .map((el) => `${el.tagName.toLowerCase()}${el.classList.length === 0 ? '' : `.${Array.from(el.classList).join('.')}`}`);
      const chain: string[] = [];
      let node: Element | null = dock;
      while (node !== null) {
        const cs = getComputedStyle(node);
        chain.push(`${node.tagName.toLowerCase()}${node.classList.length === 0 ? '' : `.${Array.from(node.classList).join('.')}`} [pos=${cs.position} z=${cs.zIndex} tf=${cs.transform === 'none' ? '-' : 'T'} ov=${cs.overflow}]`);
        node = node.parentElement;
      }
      return {
        tag,
        hit: stack[0] ?? null,
        backdropZ: backdrop === null ? '-' : getComputedStyle(backdrop).zIndex,
        dockChain: chain,
      };
    }, label);

  const results: unknown[] = [];
  results.push(await probe('baseline'));

  await page.addStyleTag({ content: '.discover-page{z-index:130 !important}' });
  results.push(await probe('discoverPage-z130'));

  await page.addStyleTag({ content: '.discover-page{z-index:auto !important; overflow:visible !important}' });
  results.push(await probe('discoverPage-overflow-visible'));

  await page.addStyleTag({ content: '.lib-sheet__actions{position:relative !important; z-index:200 !important}' });
  results.push(await probe('actions-positioned-z200'));
  console.log('MATRIX=' + JSON.stringify(results, null, 2));
});
