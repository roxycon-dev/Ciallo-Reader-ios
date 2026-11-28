import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { encode } from 'fast-png';

const EPUB = readFileSync('C:/Users/GuanXingRen/Downloads/novel-reader (1)/IOS/parity/fixtures/volume-flight-parity.epub');
const TITLE = '整卷飞行验收';
const SOURCE_HOST = 'wenku8.ywy.moe';

test('stacking context membership markers', async ({ page }) => {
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
    id: 9001, title: TITLE, author: 'Ciallo 对拍工坊', coverUrl: '/covers/fixture.png',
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
    if (url.pathname === `/api/books/9001`) { await route.fulfill(json(book)); return; }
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
  await page.waitForTimeout(600);

  const out = await page.evaluate(() => {
    const discover = document.querySelector('.discover-page');
    const shell = document.querySelector('.main-shell');
    if (!(discover instanceof HTMLElement) || !(shell instanceof HTMLElement)) return { error: 'missing anchors' };

    const mk = (id: string, z: number, parent: HTMLElement) => {
      const d = document.createElement('div');
      d.id = id;
      d.style.cssText = `position:fixed;left:100px;top:100px;width:120px;height:120px;background:red;z-index:${String(z)};pointer-events:none`;
      parent.appendChild(d);
      return d;
    };
    // inner marker lives INSIDE .discover-page with a HIGHER z than the outer marker.
    const inner = mk('probe-inner', 500, discover);
    const outer = mk('probe-outer', 400, shell);
    const hit = document.elementFromPoint(160, 160);
    const innerWins = hit === inner;
    inner.remove();
    outer.remove();

    const cs = getComputedStyle(discover);
    const pick = (names: string[]) => Object.fromEntries(names.map((n) => [n, cs.getPropertyValue(n)]));
    return {
      innerAboveOuter: innerWins,
      hitId: hit === null ? null : (hit.id || hit.className),
      discoverPage: pick([
        'position', 'z-index', 'overflow', 'isolation', 'contain', 'will-change',
        'transform', 'filter', 'backdrop-filter', 'opacity', 'mix-blend-mode',
        'transform-style', 'perspective', 'clip-path', 'mask', 'aspect-ratio',
      ]),
      // Which ancestor chain does the backdrop actually sit under?
      backdropChain: (() => {
        const chain: string[] = [];
        let n: Element | null = document.querySelector('.lib-sheet-backdrop');
        while (n !== null) {
          const s = getComputedStyle(n);
          chain.push(`${n.tagName.toLowerCase()}${n.classList.length === 0 ? '' : `.${Array.from(n.classList).join('.')}`} pos=${s.position} z=${s.zIndex} ov=${s.overflow} iso=${s.isolation} bf=${s.backdropFilter}`);
          n = n.parentElement;
        }
        return chain;
      })(),
    };
  });
  console.log('MARKERS=' + JSON.stringify(out, null, 2));
});
