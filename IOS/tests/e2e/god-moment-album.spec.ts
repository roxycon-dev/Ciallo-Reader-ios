import { expect, test, type Locator } from '@playwright/test';
import { zipSync } from 'fflate';
import { encode } from 'fast-png';

function solidPage(red: number, green: number, blue: number): Buffer {
  const data = new Uint8Array(64 * 96 * 4);
  for (let offset = 0; offset < data.length; offset += 4) data.set([red, green, blue, 255], offset);
  return Buffer.from(encode({ width: 64, height: 96, data, channels: 4, depth: 8 }));
}

async function expectOrange(image: Locator, width: number): Promise<void> {
  await expect.poll(() => image.evaluate((node: HTMLImageElement) => {
    if (node.naturalWidth === 0) return [0, 0];
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const context = canvas.getContext('2d')!;
    context.drawImage(node, Math.floor(node.naturalWidth / 2), Math.floor(node.naturalHeight / 2), 1, 1, 0, 0, 1, 1);
    const [red, green] = context.getImageData(0, 0, 1, 1).data;
    return [node.naturalWidth, red! - green! > 50 ? 1 : 0];
  })).toEqual([width, 1]);
}

test('an album God Moment retains its original for editing and displays its saved cover in the ranking', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('onboarding_skip_button').click({ timeout: 30_000 });
  const upload = page.waitForEvent('filechooser');
  await page.getByTestId('empty_bookshelf_import_button').click();
  await (await upload).setFiles({ name: '相册神回验收.cbz', mimeType: 'application/vnd.comicbook+zip',
    buffer: Buffer.from(zipSync({ '01.png': solidPage(30, 190, 55), '02.png': solidPage(70, 90, 150) })) });
  await page.getByRole('button', { name: '继续阅读', exact: true }).click();
  await page.getByRole('button', { name: '下一页', exact: true }).click();
  await expect(page.getByText('2 / 2', { exact: true })).toBeVisible();
  const mark = page.getByRole('button', { name: '标记神回', exact: true });
  await mark.click();
  const create = page.getByRole('dialog', { name: '新建神回' });
  const picker = page.waitForEvent('filechooser');
  await create.getByRole('button', { name: '从相册选择', exact: true }).click();
  await (await picker).setFiles({ name: 'album.png', mimeType: 'image/png', buffer: solidPage(240, 125, 35) });
  await expectOrange(create.locator('.god-sheet__cover-img'), 450);
  await create.getByRole('button', { name: '添加到神回排行榜', exact: true }).click();
  await expect(create).toBeHidden();
  await expect(page.getByText('2 / 2', { exact: true })).toBeVisible();

  await mark.click();
  const edit = page.getByRole('dialog', { name: '编辑神回' });
  await expect(edit.getByRole('button', { name: '第2页封面', exact: true })).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('.god-sheet')).toHaveAttribute('data-cover-key', /^album\|god_covers\/[\da-f-]{36}\.source#.*#god_covers\/[\da-f-]{36}\.png#/);
  await expectOrange(edit.locator('.god-sheet__cover-img'), 450);
  await edit.getByRole('button', { name: '裁剪', exact: true }).click();
  const crop = page.getByRole('dialog', { name: '裁剪封面' });
  await expectOrange(crop.locator('.gocc-image'), 64);
  await crop.getByRole('button', { name: '取消', exact: true }).first().click();
  await expect(crop).toBeHidden();
  await edit.getByRole('button', { name: '取消', exact: true }).click();
  await expect(edit).toBeHidden();

  await page.locator('.comic-core').getByRole('button', { name: '返回', exact: true }).click();
  await page.getByRole('button', { name: '统计', exact: true }).click();
  await page.locator('.god-rank-card').getByRole('button', { name: '查看全部', exact: true }).click();
  const cover = page.locator('.god-cover__img').first();
  await expect(cover).toHaveAttribute('src', /^blob:/);
  await expectOrange(cover, 900);
});
