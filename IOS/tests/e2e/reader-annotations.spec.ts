import { expect, test, type Page } from '@playwright/test';

const TARGET = '重复选段用来验收下划线';
const NOTE = '第二条选段的批注';

async function enterApp(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.getByTestId('onboarding_screen')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('onboarding_skip_button').click();
  await expect(page.locator('.main-shell')).toBeVisible({ timeout: 15_000 });
}

test('reader preserves the second repeated underline across vertical, scroll and paged modes', async ({ page }) => {
  test.setTimeout(90_000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await enterApp(page);
  const chooser = page.waitForEvent('filechooser');
  await page.getByTestId('empty_bookshelf_import_button').click();
  await (await chooser).setFiles({
    name: '批注回归.txt', mimeType: 'text/plain',
    buffer: Buffer.from(`第一章 批注\n${TARGET}。\n${'中间隔着一段内容，需要滑动正文才能到达已经标注的位置。\n'.repeat(54)}${TARGET}。\n`),
  });
  await page.getByRole('button', { name: '继续阅读', exact: true }).click();
  const stage = page.locator('.rd-stage');
  await expect(stage).toContainText(TARGET, { timeout: 20_000 });
  const openMenu = async (): Promise<void> => {
    const more = page.getByRole('button', { name: '更多', exact: true });
    if (!await more.isVisible()) await stage.tap();
    await more.click();
  };
  await openMenu();
  await page.getByRole('menuitem', { name: '排版设置' }).click();
  await expect(page.getByRole('heading', { name: '阅读排版', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '竖排', exact: true }).click();
  await page.locator('.rd-sheet-backdrop').first().click({ position: { x: 4, y: 4 } });

  const reader = page.frameLocator('[data-testid="rd-vertical-body"]').locator('#reader');
  await expect(reader).toContainText(TARGET);
  const secondOffset = await reader.evaluate((root, target) => {
    const hits: { node: Text; offset: number; base: number }[] = [];
    for (const span of [...root.querySelectorAll<HTMLElement>('[data-offset]')]) {
      for (const node of [...span.childNodes]) {
        const text = node.textContent ?? '';
        if (node.nodeType !== Node.TEXT_NODE) continue;
        for (let at = text.indexOf(target); at >= 0; at = text.indexOf(target, at + target.length)) {
          hits.push({ node: node as Text, offset: at, base: Number(span.dataset.offset) });
        }
      }
    }
    // Two identical passages exist; select the second, which a bookmark-only implementation cannot address.
    if (hits.length !== 2) throw new Error(`expected two occurrences, got ${String(hits.length)}`);
    const { node, offset, base } = hits[1]!;
    const range = root.ownerDocument.createRange();
    range.setStart(node, offset);
    range.setEnd(node, offset + target.length);
    root.ownerDocument.getSelection()?.removeAllRanges();
    root.ownerDocument.getSelection()?.addRange(range);
    return base + offset;
  }, TARGET);

  await page.getByRole('button', { name: '查词与批注', exact: true }).click({ timeout: 10_000 });
  const sheet = page.getByTestId('reader-selection-sheet');
  await expect(sheet.getByText('正文选段', { exact: true })).toBeVisible();
  await expect.poll(() => sheet.getByLabel('选中文字').evaluate((input: HTMLTextAreaElement) =>
    input.value.slice(input.selectionStart, input.selectionEnd))).toBe(TARGET);
  await sheet.getByRole('button', { name: '添加批注', exact: true }).click();
  await expect(sheet.getByText('范围批注', { exact: true })).toBeVisible();
  await sheet.getByRole('button', { name: '下划线', exact: true }).click();
  await sheet.getByLabel('笔记（可选）').fill(NOTE);
  await sheet.getByRole('button', { name: '保存', exact: true }).click();
  await expect(sheet).toBeHidden();

  const underlinedAt = (): Promise<number[]> => reader.evaluate((root, target) => [...root.querySelectorAll<HTMLElement>('[data-offset]')]
    .filter((span) => span.textContent === target && getComputedStyle(span).textDecorationLine.includes('underline'))
    .map((span) => Number(span.dataset.offset)), TARGET);
  await expect.poll(underlinedAt).toEqual([secondOffset]);

  await openMenu();
  await page.getByRole('menuitem', { name: '排版设置' }).click();
  await page.getByRole('button', { name: '横排', exact: true }).click();
  await page.getByRole('button', { name: '上下滚动', exact: true }).click();
  await page.locator('.rd-sheet-backdrop').first().click({ position: { x: 4, y: 4 } });
  const scroller = page.locator('.rd-scroll');
  const mark = scroller.locator('[data-reader-mark="underline"]');
  await expect(mark).toHaveCount(1);
  await expect(mark).toHaveText(TARGET);
  await expect(mark).toHaveAttribute('data-reader-mark-start', String(secondOffset));
  await scroller.evaluate((element) => { element.scrollTop = 0; });
  await expect(mark).not.toBeInViewport();

  const annotations = page.getByTestId('reader-annotations-sheet');
  const openAnnotations = async (): Promise<void> => {
    await openMenu();
    await page.getByRole('menuitem', { name: '书签与批注' }).click();
    await expect(annotations).toBeVisible();
  };
  await openAnnotations();
  await expect(annotations.getByRole('heading', { name: '范围批注', exact: true })).toBeVisible();
  await annotations.getByRole('button', { name: new RegExp(NOTE) }).click();
  await expect(annotations).toBeHidden();
  await expect(mark).toBeInViewport();

  await openMenu();
  await page.getByRole('menuitem', { name: '排版设置' }).click();
  await page.getByRole('button', { name: '覆盖', exact: true }).click({ timeout: 10_000 });
  await page.locator('.rd-sheet-backdrop').first().click({ position: { x: 4, y: 4 } });
  await openAnnotations();
  await annotations.getByRole('button', { name: new RegExp(NOTE) }).click();
  const pageMark = page.locator('.page-turn-container [data-reader-mark="underline"]');
  await expect(pageMark).toHaveAttribute('data-reader-mark-start', String(secondOffset));
  await expect(pageMark).toBeInViewport();

  await openAnnotations();
  await annotations.getByRole('button', { name: '删除', exact: true }).click();
  await expect(annotations.getByRole('heading', { name: '范围批注', exact: true })).toHaveCount(0);
  await expect(annotations.getByText(NOTE, { exact: true })).toHaveCount(0);
  await page.locator('.rd-sheet-backdrop').filter({ has: annotations }).click({ position: { x: 4, y: 4 } });
  await expect(pageMark).toHaveCount(0);
});
