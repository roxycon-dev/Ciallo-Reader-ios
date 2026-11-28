import { expect, test } from '@playwright/test';
import { encode } from 'fast-png';

const mangaId = '11111111-1111-4111-8111-111111111111';
const chapterId = '22222222-2222-4222-8222-222222222222';
const tagId = '33333333-3333-4333-8333-333333333333';
const title = '在线神回验收';
const chapterTitle = '第一话 神回验收';

function pagePng(red: number, green: number): Buffer {
  const pixels = new Uint8Array(64 * 96 * 4);
  for (let offset = 0; offset < pixels.length; offset += 4) pixels.set([red, green, 30, 255], offset);
  return Buffer.from(encode({ width: 64, height: 96, channels: 4, depth: 8, data: pixels }));
}

test('online God Moment saves the current authenticated comic page and returns to its chapter', async ({ page }) => {
  test.setTimeout(90_000);
  const first = pagePng(180, 30), second = pagePng(30, 180);
  const imageRequests: Record<string, string>[] = [];
  const manga = { id: mangaId, type: 'manga', attributes: { title: { en: title }, altTitles: [], description: { en: title },
    status: 'ongoing', originalLanguage: 'zh', updatedAt: '2026-10-28T00:00:00Z', contentRating: 'safe',
    tags: [{ id: tagId, attributes: { name: { en: 'Adventure' }, group: 'genre' } }] },
  relationships: [{ type: 'cover_art', attributes: { fileName: 'cover.png' } }, { type: 'author', attributes: { name: '验收作者' } }] };
  const chapter = { id: chapterId, type: 'chapter', attributes: { chapter: '1', title: chapterTitle, translatedLanguage: 'zh', externalUrl: null,
    publishAt: '2026-10-28T00:00:00Z', pages: 2 }, relationships: [{ type: 'manga', id: mangaId }] };
  await page.route(/^https:\/\//, async (route) => {
    const request = route.request();
    const { hostname, pathname } = new URL(request.url());
    const cors = { 'access-control-allow-origin': '*' };
    if (request.method() === 'OPTIONS') {
      await route.fulfill({ status: 204, headers: { ...cors, 'access-control-allow-methods': 'GET,POST,OPTIONS', 'access-control-allow-headers': '*' } });
      return;
    }
    if (hostname === 'uploads.mangadex.org' || hostname === 'images.example') {
      if (pathname.endsWith('/2.png')) imageRequests.push(request.headers());
      await route.fulfill({ status: 200, contentType: 'image/png', body: pathname.endsWith('/2.png') ? second : first, headers: cors });
      return;
    }
    if (hostname !== 'api.mangadex.org') { await route.abort('failed'); return; }
    let data: object;
    if (pathname === '/manga/tag') data = { data: [{ id: tagId, attributes: { name: { en: 'Adventure' }, group: 'genre' } }] };
    else if (pathname.startsWith('/at-home/server/')) data = { baseUrl: 'https://images.example', chapter: { hash: 'fixture', data: ['1.png', '2.png'], dataSaver: ['1.png', '2.png'] } };
    else if (pathname.endsWith('/feed') || pathname === '/chapter') data = { data: [chapter], total: 1, limit: 30, offset: 0 };
    else if (pathname === `/manga/${mangaId}`) data = { data: manga };
    else data = { data: [manga], total: 1, limit: 30, offset: 0 };
    await route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify(data) });
  });

  await page.goto('/');
  await page.getByTestId('onboarding_skip_button').click({ timeout: 30_000 });
  await page.getByRole('button', { name: '发现', exact: true }).click();
  await page.getByRole('button', { name: /聚合发现/ }).click();
  await page.getByRole('button', { name: 'MangaDex 漫画', exact: true }).click();
  await page.getByRole('button', { name: `打开 ${title}`, exact: true }).click({ timeout: 25_000 });
  const chapters = page.locator('[data-route="comicChapters"]');
  await expect(chapters).toContainText(chapterTitle);
  await expect(chapters.locator('.cc-hero__author')).toHaveText('作者：验收作者');
  await chapters.getByRole('button', { name: '喜欢，加入我喜欢的', exact: true }).click();
  await expect(chapters.getByRole('button', { name: '已喜欢，点击取消喜欢', exact: true })).toBeVisible();
  await chapters.getByRole('button', { name: /继续阅读/ }).click();
  const reader = page.locator('.comic-core');
  await expect(reader.locator('.comic-engine-layer img').first()).toHaveAttribute('src', /^blob:/);
  await reader.getByRole('button', { name: '下一页', exact: true }).click();
  await expect(reader.getByText('2 / 2', { exact: true })).toBeVisible();
  await expect.poll(() => imageRequests.length).toBeGreaterThan(0);
  const countBeforeGod = imageRequests.length;
  await reader.getByRole('button', { name: '标记神回', exact: true }).click();
  const editor = page.getByRole('dialog', { name: '新建神回' });
  await expect(editor.getByRole('button', { name: '第2页封面', exact: true })).toHaveAttribute('aria-pressed', 'true');
  const cover = editor.locator('.god-sheet__cover-img');
  await expect.poll(() => cover.evaluate((image: HTMLImageElement) => {
    if (!image.naturalWidth) return 0;
    const canvas = document.createElement('canvas'); canvas.width = canvas.height = 1;
    const context = canvas.getContext('2d')!;
    context.drawImage(image, 225, 300, 1, 1, 0, 0, 1, 1);
    const [red, green] = context.getImageData(0, 0, 1, 1).data;
    return green! - red!;
  })).toBeGreaterThan(50);
  expect(imageRequests.length).toBeGreaterThan(countBeforeGod);
  expect(imageRequests.at(-1)?.['user-agent']).toBe(imageRequests[0]?.['user-agent']);
  await editor.getByRole('textbox', { name: '随笔' }).fill('第二页的在线神回');
  await editor.getByRole('button', { name: '添加到神回排行榜', exact: true }).click();
  await expect(editor).toBeHidden();
  await reader.getByRole('button', { name: '返回', exact: true }).click();
  await expect(chapters.locator('.cc-god-card')).toContainText(chapterTitle);
  await chapters.getByRole('button', { name: '返回', exact: true }).click();
  await page.getByRole('button', { name: '统计', exact: true }).click();
  await page.locator('.god-rank-card').getByRole('button', { name: '查看全部', exact: true }).click();
  const ranking = page.locator('.god-screen');
  await expect(ranking.locator('.god-cover__img').first()).toHaveAttribute('src', /^blob:/);
  await ranking.locator('.god-item').first().click();
  await expect(chapters).toContainText(title);
  await expect(chapters.locator('.cc-hero__author')).toHaveText('作者：验收作者');
  await expect.poll(() => chapters.locator('.cc-hero__cover-img').evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(64);
  await expect(chapters.locator('.cc-god-card')).toContainText(chapterTitle);
});
