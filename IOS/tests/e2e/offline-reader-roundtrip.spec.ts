import { expect, test } from '@playwright/test';
import { strToU8, zipSync } from 'fflate';

function paragraphs(label: string): string[] {
  return Array.from({ length: 180 }, (_, i) => `${label}第${i + 1}段，从山脚一直走到山顶，远处有一条奔腾的河流。`);
}

function epub(title: string): Buffer {
  const html = (body: string) => strToU8(
    `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>${title}</title></head><body>${body}</body></html>`,
  );
  return Buffer.from(zipSync({
    mimetype: [strToU8('application/epub+zip'), { level: 0 }],
    'META-INF/container.xml': strToU8('<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container" version="1.0"><rootfiles><rootfile full-path="book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'),
    'book.opf': strToU8(`<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id">
      <metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">urn:roundtrip</dc:identifier><dc:title>${title}</dc:title><dc:language>zh</dc:language></metadata>
      <manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="chapter" href="text.xhtml" media-type="application/xhtml+xml"/></manifest>
      <spine><itemref idref="chapter"/></spine></package>`),
    'nav.xhtml': html('<nav epub:type="toc"><ol><li><a href="text.xhtml">第一章 河流</a></li></ol></nav>'),
    'text.xhtml': html(paragraphs(title).map((p) => `<p>${p}</p>`).join('')),
  }));
}

test.beforeEach(async ({ page }, info) => {
  // Keep boot-time catalog refreshes offline, without intercepting the local
  // reader, its database, or the file picker.
  await page.route(/^https?:\/\//, (route) =>
    new URL(route.request().url()).origin === new URL(String(info.project.use.baseURL)).origin
      ? route.continue()
      : route.fulfill({ status: 503, headers: { 'access-control-allow-origin': '*' }, body: '' }));
});

test('first launch TXT: touch the default shelf and turn a page without changing settings', async ({ page }, info) => {
  test.setTimeout(120_000);
  await page.goto('/');
  await page.getByTestId('onboarding_skip_button').tap({ timeout: 30_000 });
  const chooser = page.waitForEvent('filechooser');
  await page.getByTestId('empty_bookshelf_import_button').tap();
  await (await chooser).setFiles({
    name: '晨读手记.txt', mimeType: 'text/plain',
    buffer: Buffer.from(`第一章 山谷\n${paragraphs('晨读').join('\n')}`),
  });
  await expect(page.getByRole('listbox', { name: '3D 书架' })).toBeVisible({ timeout: 25_000 });
  await page.getByRole('button', { name: '继续阅读', exact: true }).tap();
  const surface = page.locator('.rd-stage .page-curl-container');
  const progress = page.locator('.rd-overlay-title').filter({ hasText: '页 · 第' });
  await expect(surface).toContainText('晨读第1段', { timeout: 25_000 });
  await expect(progress).toHaveText(/^第 1\//);
  await page.screenshot({ path: info.outputPath('default-1.png') });
  const bounds = await surface.boundingBox();
  if (!bounds) throw new Error('Missing default reader viewport');
  await surface.tap({ position: { x: Math.floor(bounds.width * 0.9), y: Math.floor(bounds.height * 0.5) } });
  await expect(progress).toHaveText(/^第 2\//);
  await expect(surface).not.toContainText('晨读第1段');
  await expect(surface).toContainText(/晨读第\d+段/);
  await page.screenshot({ path: info.outputPath('default-2.png') });
});

test('offline TXT and EPUB restore different reading and bookmark pages after a shelf reload', async ({ page }, info) => {
  test.setTimeout(210_000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await page.getByTestId('onboarding_skip_button').click({ timeout: 30_000 });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const stage = page.locator('.rd-stage');
  const body = page.locator('.page-turn-container .rd-page').first();
  const slider = page.locator('.rd-chapter-slider-input');
  const showMenu = async () => {
    if (!(await button('更多').isVisible())) await stage.tap();
    await expect(button('更多')).toBeVisible();
  };
  const leave = async () => {
    await button('返回').click();
    await expect(stage).toHaveCount(0);
    await expect(page.locator('.main-shell')).toBeVisible({ timeout: 20_000 });
  };
  const pick = async (name: string, buffer: Buffer, first = false) => {
    const chooser = page.waitForEvent('filechooser');
    await (first ? page.getByTestId('empty_bookshelf_import_button') : button('导入新书')).click();
    await (await chooser).setFiles({ name, buffer, mimeType: name.endsWith('.epub') ? 'application/epub+zip' : 'text/plain' });
  };
  const card = (title: string) => page.locator('.hp-book-card').filter({ hasText: title });
  const saved: Array<{ title: string; bookmark: string; progress: string }> = [];
  for (const [i, title] of ['星野手记', '潮汐手记'].entries()) {
    await test.step(`${title}: import, turn, bookmark page 3, leave page 5`, async () => {
      if (i === 0) {
        await pick(`${title}.txt`, Buffer.from(`第一章 星野\n${paragraphs(title).join('\n')}`), true);
        await button('切换列表').click();
      } else {
        await pick(`${title}.epub`, epub(title));
      }
      await card(title).click({ timeout: 25_000 });
      await expect(stage).toContainText(`${title}第1段`, { timeout: 25_000 });
      await showMenu();
      if (i === 0) {
        await button('更多').click();
        await page.getByRole('menuitem', { name: '排版设置' }).click();
        await button('覆盖').click();
        await page.locator('.rd-sheet-backdrop').first().click({ position: { x: 4, y: 4 } });
      }
      await expect(slider).toBeEnabled();
      await slider.press('ArrowRight');
      await slider.press('ArrowRight');
      await expect(slider).toHaveAttribute('aria-valuetext', /^3 \/ /);
      const bookmark = await body.innerText();
      await button('书签').click();
      await expect(button('书签')).toHaveAttribute('aria-pressed', 'true');
      await slider.press('ArrowRight');
      await slider.press('ArrowRight');
      await expect(slider).toHaveAttribute('aria-valuetext', /^5 \/ /);
      const progress = await body.innerText();
      expect(progress).not.toEqual(bookmark);
      saved.push({ title, bookmark, progress });
      await leave();
    });
  }
  // A further import reloads the shelf from the database. Web preview stores it in
  // memory, so reloading the entire browser document would instead erase all books.
  await pick('对照册.txt', Buffer.from('第一章 对照\n只用于刷新书架。'));
  await expect(card('对照册')).toBeVisible({ timeout: 25_000 });
  for (const { title, bookmark, progress } of saved) {
    await test.step(`${title}: reopen page 5, return to bookmark page 3`, async () => {
      await card(title).click();
      await expect(body).toHaveText(progress, { timeout: 25_000 });
      await showMenu();
      await expect(slider).toHaveAttribute('aria-valuetext', /^5 \/ /);
      await page.screenshot({ path: info.outputPath(`${title}-reopened-5.png`), animations: 'disabled' });
      await button('更多').click();
      await page.getByRole('menuitem', { name: '书签与批注' }).click();
      await page.getByTestId('reader-annotations-sheet').locator('.rd-bookmark-main').click();
      await expect(slider).toHaveAttribute('aria-valuetext', /^3 \/ /);
      await expect(body).toHaveText(bookmark);
      await page.screenshot({ path: info.outputPath(`${title}-bookmark-3.png`), animations: 'disabled' });
      await leave();
    });
  }
  await info.attach('offline-roundtrip.json', { body: JSON.stringify(saved), contentType: 'application/json' });
  expect(errors).toEqual([]);
});
