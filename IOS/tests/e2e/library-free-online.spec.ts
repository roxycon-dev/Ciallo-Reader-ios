import { expect, test } from '@playwright/test';

// Synthetic, original text. Only HTTP responses are substituted; the production source
// registry, parser, routing, directory, chapter loader and reading UI stay in the loop.
const title = '雨后灯塔';
const bookId = '9901248105';
const first = '傍晚，灯塔管理员把潮汐表压在一只蓝色的杯子下面。';
const second = '到了清晨，远处的白帆终于绕过了浅滩。';
const context = (pageData: unknown) =>
  '<script type="application/json" id="vite-plugin-ssr_pageContext">' +
  JSON.stringify({ pageContext: { pageProps: { pageData } } }) + '</script>';

function sourceResponse(url: URL): string | null {
  if (url.pathname === '/search/') {
    const records = url.searchParams.get('kw') === title ? [{ bid: bookId, bName: title, bAuth: '小舟' }] : [];
    return context({ bookInfo: { records } });
  }
  if (url.pathname === '/book/' + bookId + '/') {
    return '<meta property="og:novel:book_name" content="' + title + '">' +
      '<meta property="og:novel:author" content="小舟"><meta property="og:description" content="港口两日记">' +
      context({ bookInfo: { bookId } });
  }
  if (url.pathname === '/book/' + bookId + '/catalog/') {
    return context({ bookId, chapterTotalCnt: 2, vs: [{ vN: '海港', cs: [
      { id: 101, cN: '夜航', sS: 1 }, { id: 102, cN: '晨光', sS: 1 },
    ] }] });
  }
  for (const [chapterId, paragraph] of [[101, first], [102, second]] as const) {
    if (url.pathname === '/chapter/' + bookId + '/' + chapterId + '/') {
      return context({ bookInfo: { bookId }, chapterInfo: { chapterId, price: 0 } }) +
        '<div id="c-' + chapterId + '"><p>' + paragraph + '</p></div>';
    }
  }
  return null;
}

test.use({ serviceWorkers: 'block' });
test('fresh install: search a free novel, open its online catalog, read both chapters and return', async ({ page, baseURL }) => {
  test.setTimeout(85_000);
  page.setDefaultTimeout(8_000);
  const appOrigin = new URL(baseURL!).origin;
  const seen = new Set<string>();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.context().route((url) => url.origin !== appOrigin || url.pathname === '/__proxy', async (route) => {
    const url = new URL(route.request().url());
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
    const isSource = url.origin === 'https://m.qidian.com' && route.request().method() === 'GET';
    const html = isSource ? sourceResponse(url) : null;
    if (html === null) return route.fulfill({ status: 204, headers });
    seen.add(url.pathname);
    return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', headers, body: html });
  });

  await page.goto('/', { waitUntil: 'domcontentloaded', timeout: 30_000 });
  await page.getByTestId('onboarding_skip_button').click({ timeout: 45_000 });
  await page.getByRole('button', { name: '书库', exact: true }).click();
  await page.getByTestId('welcome_online_search_card').click();
  await page.locator('.lib-search__source').click();
  await page.getByRole('button', { name: /起点中文网/ }).click();
  const query = page.getByRole('textbox', { name: '搜索书名或作者' });
  await query.fill(title);
  await query.press('Enter');
  await page.locator('.lib-novel-card').filter({ hasText: title }).click({ timeout: 25_000 });
  const detail = page.getByRole('dialog', { name: title });
  await expect(detail).toContainText('港口两日记', { timeout: 20_000 });
  await expect(detail.getByRole('button', { name: '整本下载到书架' })).toHaveCount(0);
  await detail.getByRole('button', { name: '查看在线目录' }).click();
  const directory = page.locator('[data-route="comicChapters"]');
  const chapters = directory.locator('.cc-chapter-card');
  await expect(chapters).toHaveCount(2, { timeout: 20_000 });
  await chapters.filter({ hasText: '夜航' }).click();
  const reader = page.locator('[data-route="novelReaderOnline"]');
  await expect(reader).toContainText(first, { timeout: 20_000 });
  // Default paged mode should keep the same viewport when measurement finishes.
  // A height change here invalidates pagination and remounts the controls every frame.
  await expect(reader.locator('.online-paged-stage')).toBeAttached();
  const geometry = await reader.evaluate(async (root) => {
    const frames: string[] = [];
    const buttons = new Set<Element | null>();
    for (let i = 0; i < 20; i++) {
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      const stage = root.querySelector('.online-paged-stage');
      const measuring = stage?.classList.contains('online-paged-stage--measuring');
      frames.push((measuring ? 'measure:' : 'paged:') + stage?.clientHeight);
      buttons.add(root.querySelector('[data-testid="reader-online-controls-next"]'));
    }
    return { frames, buttonCount: buttons.size, header: root.querySelector('.reader-top-bar')?.clientHeight };
  });
  await test.info().attach('reader-geometry', { body: JSON.stringify(geometry), contentType: 'application/json' });
  console.log('[reader-geometry]', JSON.stringify(geometry));
  expect(new Set(geometry.frames.map((frame) => frame.split(':')[1])).size, JSON.stringify(geometry)).toBe(1);
  await expect(reader.locator('.online-paged-stage[aria-hidden="false"]')).toBeVisible();
  await reader.getByTestId('reader-online-controls-next').tap();
  await expect(reader).toContainText(second, { timeout: 20_000 });
  await expect(reader.locator('.online-paged-stage[aria-hidden="false"]')).toContainText(second);
  await expect(reader.getByTestId('reader-online-controls-next')).toBeDisabled();
  await reader.getByRole('button', { name: '返回', exact: true }).click();
  await expect(chapters).toHaveCount(2);
  expect([...seen]).toEqual(expect.arrayContaining(['/search/', '/book/' + bookId + '/', '/book/' + bookId + '/catalog/',
    '/chapter/' + bookId + '/101/', '/chapter/' + bookId + '/102/']));
  expect(errors).toEqual([]);
});
