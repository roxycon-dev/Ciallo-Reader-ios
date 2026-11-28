import { expect, test, type Locator, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

const EPUB = readFileSync(new URL('../../parity/fixtures/epub-formatting-parity.epub', import.meta.url));
const TITLE = '排版验收';
const FIRST = '第一章 星野';
const SECOND = '第二章 潮汐';
const CHAPTER_1 = ['粗体星野', '斜体月光', '代码河流', '下标氢', '删除旧梦', '上标星'] as const;
const CHAPTER_2 = ['粗体潮汐', '斜体海风', '代码港湾', '下标氧', '删除旧船', '上标潮'] as const;

type StyleKind = 'bold' | 'italic' | 'code' | 'strike' | 'sub' | 'super' | 'heading';
type StyledRun = Record<StyleKind, boolean> & { text: string };

async function styledRuns(scope: Locator): Promise<StyledRun[]> {
  return scope.locator('[data-book-style]').evaluateAll((nodes) =>
    nodes.map((node) => {
      const element = node as HTMLElement;
      const css = getComputedStyle(element);
      const tag = element.tagName.toLowerCase();
      const weight = Number.parseInt(css.fontWeight, 10);
      const base = element.closest('.rd-body, .rd-text, .rd-page');
      const baseFontSize = base === null ? 0 : Number.parseFloat(getComputedStyle(base).fontSize);
      const fontSize = Number.parseFloat(css.fontSize);
      const decoration = `${css.textDecorationLine} ${css.textDecoration}`.toLowerCase();
      return {
        text: (element.textContent ?? '').trim(),
        bold: Number.isFinite(weight) ? weight >= 600 : css.fontWeight === 'bold',
        italic: css.fontStyle === 'italic' || css.fontStyle.startsWith('oblique'),
        code:
          /monospace|ui-monospace|menlo|courier|consolas/i.test(css.fontFamily) ||
          ['code', 'pre', 'kbd', 'samp'].includes(tag),
        strike: decoration.includes('line-through') || ['s', 'del', 'strike'].includes(tag),
        sub: css.verticalAlign === 'sub',
        super: css.verticalAlign === 'super',
        heading: baseFontSize > 0 && fontSize > baseFontSize * 1.1,
      };
    }),
  );
}

async function expectStyled(scope: Locator, text: string, kind: StyleKind): Promise<void> {
  await expect
    .poll(async () => (await styledRuns(scope)).some((run) => run.text.includes(text) && run[kind]), {
      timeout: 20_000,
      message: `expected "${text}" to render with ${kind}`,
    })
    .toBe(true);
}

async function expectChapterStyled(scope: Locator, labels: readonly string[]): Promise<void> {
  const kinds: readonly StyleKind[] = ['bold', 'italic', 'code', 'sub', 'strike', 'super'];
  for (const [index, label] of labels.entries()) {
    const kind = kinds[index] as StyleKind;
    await expectStyled(scope, label, kind);
  }
}

async function enterApp(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.getByTestId('onboarding_screen')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('onboarding_skip_button').click();
  await expect(page.locator('.main-shell')).toBeVisible({ timeout: 15_000 });
}

test('EPUB rich text survives horizontal scroll and cover page mode with two chapters', async ({ page }) => {
  test.setTimeout(150_000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await enterApp(page);

  const chooser = page.waitForEvent('filechooser');
  await page.getByTestId('empty_bookshelf_import_button').click();
  await (await chooser).setFiles({
    name: `${TITLE}.epub`,
    mimeType: 'application/epub+zip',
    buffer: EPUB,
  });

  await expect(page.getByText(TITLE, { exact: true }).first()).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: '继续阅读', exact: true }).click();

  const stage = page.locator('.rd-stage');
  await expect(stage).toBeVisible({ timeout: 20_000 });
  await expect(stage).toContainText('粗体星野', { timeout: 30_000 });

  const typographyHeading = page.getByRole('heading', { name: '阅读排版', exact: true });
  const openTypography = async (): Promise<void> => {
    const more = page.getByRole('button', { name: '更多', exact: true });
    if (!(await more.isVisible())) await stage.tap();
    await more.click();
    await page.getByRole('menuitem', { name: '排版设置' }).click();
    await expect(typographyHeading).toBeVisible();
  };
  const closeTypography = async (): Promise<void> => {
    await page
      .locator('.rd-sheet-backdrop')
      .filter({ has: typographyHeading })
      .click({ position: { x: 4, y: 4 } });
    await expect(typographyHeading).toBeHidden();
  };

  // Reader settings: horizontal text + continuous vertical scroll.
  await openTypography();
  await page.getByRole('button', { name: '横排', exact: true }).click();
  await page.getByRole('button', { name: '上下滚动', exact: true }).click();
  await closeTypography();

  const scroller = page.locator('.rd-scroll');
  await expect(scroller).toBeVisible({ timeout: 15_000 });
  expect(await scroller.evaluate((element) => getComputedStyle(element).writingMode)).toMatch(
    /horizontal|lr-tb/,
  );
  await expectChapterStyled(scroller, CHAPTER_1);

  await expectStyled(scroller, '粗斜桅杆', 'bold');
  await expectStyled(scroller, '粗斜桅杆', 'italic');
  await expectStyled(scroller, '段内小标题', 'heading');
  await expectStyled(scroller, '插图后保留粗体', 'bold');
  await expect.poll(() => scroller.locator('img').first().evaluate((img) => (img as HTMLImageElement).naturalWidth)).toBe(12);

  // Reader settings: cover page-turn mode keeps the same computed formatting.
  await openTypography();
  await page.getByRole('button', { name: '覆盖', exact: true }).click();
  await closeTypography();

  const pager = page.locator('.page-turn-container');
  await expect(pager).toHaveAttribute('data-page-turn-mode', 'COVER', { timeout: 15_000 });
  await expect(pager.locator('.rd-page').first()).toContainText('粗体星野');
  await expectChapterStyled(pager, CHAPTER_1);

  // Chapter switch: the next chapter's own spans render, and going back keeps
  // chapter one's spans intact (formatting was persisted per chapter, not per view).
  const nextChapter = page.getByRole('button', { name: '下一章', exact: true });
  if (!(await nextChapter.isVisible())) await stage.tap();
  await nextChapter.click();
  await expect(page.locator('.rd-bar-title')).toHaveText(SECOND, { timeout: 20_000 });
  await expect(pager.locator('.rd-page').first()).toContainText('粗体潮汐', { timeout: 20_000 });
  await expectChapterStyled(pager, CHAPTER_2);

  const prevChapter = page.getByRole('button', { name: '上一章', exact: true });
  if (!(await prevChapter.isVisible())) await stage.tap();
  await prevChapter.click();
  await expect(page.locator('.rd-bar-title')).toHaveText(FIRST, { timeout: 20_000 });
  await expectStyled(pager, '粗体星野', 'bold');
  await expectStyled(pager, '删除旧梦', 'strike');
});
