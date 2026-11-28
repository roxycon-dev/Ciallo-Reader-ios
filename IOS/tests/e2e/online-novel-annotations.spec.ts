import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';

/**
 * 在线小说（`OnlineReaderRoute textMode` → `NovelReaderScreen`）的范围批注 / 查词。
 *
 * 验收面是 Android 1.6.9 的 `NovelReaderScreen.kt:123-136 / L267-274 / L345-393`：
 *   · 选段坐标是**章节原文偏移**（不是段落内偏移）—— 章节里同一句话出现两次，
 *     选第二处后落库的 `start` 必须是第二处的偏移，而不是 `indexOf` 的第一处；
 *   · 划线只画在那一处（`data-reader-mark-start` 精确到字符）；
 *   · 批注按「书 + 章」分桶（同一份正文换章不得串味），可跨路由重进、可删除；
 *   · 顶栏词典入口只做一次：本地离线词典库为空时给「先导入词典」空态，全程不联网。
 *
 * 数据来自 `tests/fixtures/xbookcn`（离线书源快照）：只拦截外部书源，
 * 应用本体、SQLite、localStorage、渲染都走生产代码，没有真实网络与凭证。
 */

const SOURCE_HOST = 'xbookcn.app';
const BOOK_ID = 'b3068315c735';
const BOOK_TITLE = '总裁X总裁';
/** 章节正文里出现两次的短语（第二处才是被测目标）。 */
const TARGET = '余子期挂了电话';
const NOTE = '第二处重复文本的下划线验收';

/** 与 `XbookcnParser.chapterText` 同一套切分：`article p` → trim → `\n\n` 拼接。 */
function chapterParagraphs(): string[] {
  const html = readFileSync(resolve('tests/fixtures/xbookcn/chapter.html'), 'utf8');
  const article = /<article[^>]*>([\s\S]*?)<\/article>/.exec(html)?.[1] ?? '';
  const paragraphs = [...article.matchAll(/<p>([\s\S]*?)<\/p>/g)]
    .map((match) => (match[1] ?? '').replace(/<[^>]+>/g, '').trim())
    .filter((value) => value !== '');
  expect(paragraphs.length).toBeGreaterThan(0);
  return paragraphs;
}

/** 与 `onlineParagraphOffsets` 一致：`indexOf(block, cursor)` 顺序推进。 */
function paragraphOffsets(text: string, paragraphs: readonly string[]): number[] {
  const out: number[] = [];
  let cursor = 0;
  for (const paragraph of paragraphs) {
    const found = text.indexOf(paragraph, cursor);
    const start = found >= 0 ? found : cursor;
    out.push(start);
    cursor = start + paragraph.length;
  }
  return out;
}

/** `OnlineNovelMarks.kt:14` 的桶键：`SHA-256(book + "\u0000" + chapter)`。 */
function marksBucketKey(book: string, chapter: string): string {
  return `online_reader_marks:${createHash('sha256').update(`${book}\u0000${chapter}`, 'utf8').digest('hex')}`;
}

async function interceptSource(page: Page): Promise<void> {
  const snapshot = (name: string): string =>
    readFileSync(resolve('tests/fixtures/xbookcn', `${name}.html`), 'utf8');
  await page.route(/^https?:\/\//, async (route) => {
    const url = new URL(route.request().url());
    if (['localhost', '127.0.0.1'].includes(url.hostname)) {
      await route.continue();
      return;
    }
    // 其它书源没有快照：回 204 而不是 abort，避免每个源重试三次撑爆 WebKit 渲染进程。
    if (url.hostname !== SOURCE_HOST) {
      await route.fulfill({ status: 204, body: '' });
      return;
    }
    const html = /^\/book\/[a-f0-9]+\/[0-9]+$/.test(url.pathname)
      ? snapshot('chapter')
      : url.pathname.startsWith('/book/')
        ? snapshot('detail')
        : snapshot('search');
    await route.fulfill({
      status: 200,
      contentType: 'text/html;charset=utf-8',
      body: html,
      headers: { 'access-control-allow-origin': '*' },
    });
  });
}

function reader(page: Page): Locator {
  return page.locator('[data-route="novelReaderOnline"]');
}

function readerContent(page: Page): Locator {
  return page.locator('.reader-content--novel-online');
}

/**
 * 正文里的章名标题（`.reader-novel-title-block > h2`）。
 *
 * 顶栏副标题（`.reader-online-title-sub`）在换章期间刻意保留「正在读的那一章」，
 * 所以同一章号会同时出现在顶栏与正文里。章身份断言只认**正文章节标题**这一处，
 * 不靠 first/nth 去猜。
 */
function readerChapterHeading(page: Page): Locator {
  // `.reader-novel-title` 是正文标题块的唯一 h2（顶栏副标题是 `<p>`），
  // 因此这里既不靠文本全页搜索，也不靠 first/nth。
  return readerContent(page).locator('h2.reader-novel-title');
}

function readerParagraphs(page: Page): Locator {
  return readerContent(page).locator('.reader-paragraph');
}

function chapterCard(page: Page): Locator {
  return page
    .locator('[data-route="comicChapters"]')
    .locator('[role="button"][aria-label^="001"]')
    .first();
}

async function openFirstChapter(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByTestId('onboarding_skip_button').click({ timeout: 45_000 });
  await page.getByRole('button', { name: '发现', exact: true }).click();
  await page.getByRole('tab', { name: '小说', exact: true }).click();
  await page.getByRole('button', { name: /聚合发现/ }).click();
  await page.getByRole('button', { name: '书阁', exact: true }).click();
  const work = page.getByRole('button', { name: `打开 ${BOOK_TITLE}`, exact: true });
  await expect(work).toBeVisible({ timeout: 20_000 });
  await work.click();
  await chapterCard(page).click();
  await expect(readerParagraphs(page).first()).toBeVisible({ timeout: 20_000 });
}

/** 在段落里按文本定位 `word`，返回视口内的按压点。 */
async function pressPointOf(paragraph: Locator, word: string): Promise<{ x: number; y: number }> {
  await paragraph.scrollIntoViewIfNeeded();
  const point = await paragraph.evaluate((node, needle) => {
    const walker = node.ownerDocument.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    for (let text = walker.nextNode(); text !== null; text = walker.nextNode()) {
      const at = (text.textContent ?? '').indexOf(needle);
      if (at < 0) continue;
      const range = node.ownerDocument.createRange();
      range.setStart(text, at);
      range.setEnd(text, at + needle.length);
      const rect = range.getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    }
    return null;
  }, word);
  if (point === null) throw new Error(`段落里找不到「${word}」的字符矩形`);
  return point;
}

/** 从离线快照算出全部期望值：两处出现、渲染块、块内区间、章节偏移。 */
function expectations() {
  const paragraphs = chapterParagraphs();
  const text = paragraphs.join('\n\n');
  const offsets = paragraphOffsets(text, paragraphs);
  const first = text.indexOf(TARGET);
  const second = text.indexOf(TARGET, first + TARGET.length);
  expect(first, `「${TARGET}」第一次出现`).toBeGreaterThanOrEqual(0);
  expect(second, `「${TARGET}」第二次出现`).toBeGreaterThan(first);
  expect(text.indexOf(TARGET, second + TARGET.length), '正文里应恰好出现两次').toBe(-1);
  const blockOf = (position: number): number =>
    offsets.findIndex(
      (offset, index) =>
        offset <= position && position + TARGET.length <= offset + (paragraphs[index] ?? '').length,
    );
  const hitIndex = blockOf(second);
  const firstIndex = blockOf(first);
  expect(hitIndex, '第二次出现必须完整落在同一个渲染块里').toBeGreaterThanOrEqual(0);
  expect(firstIndex, '第一次出现必须完整落在同一个渲染块里').toBeGreaterThanOrEqual(0);
  expect(firstIndex, '两处必须落在不同渲染块，才能区分「选第二处」与「选第一处」').not.toBe(hitIndex);
  const hitParagraph = paragraphs[hitIndex] as string;
  const startInParagraph = second - (offsets[hitIndex] as number);
  expect(hitParagraph.slice(startInParagraph, startInParagraph + TARGET.length)).toBe(TARGET);
  return { paragraphs, text, hitIndex, firstIndex, hitParagraph, first, second, startInParagraph };
}

/** 长按选中 `TARGET` 的第二处，并保存「下划线 + 笔记」。 */
async function saveUnderlineOnSecondOccurrence(
  page: Page,
  hitIndex: number,
  startInParagraph: number,
): Promise<void> {
  const point = await pressPointOf(readerParagraphs(page).nth(hitIndex), TARGET);
  await page.mouse.move(point.x, point.y);
  await page.mouse.down();
  await page.waitForTimeout(900);
  await page.mouse.up();

  const sheet = page.getByTestId('reader-selection-sheet');
  await expect(sheet).toBeVisible({ timeout: 10_000 });
  // 选段面板拿到的是**块内**区间（块起点由 `onlineParagraphOffsets` 补上）。
  await expect(page.getByTestId('reader-selection-range')).toHaveText(
    `${String(startInParagraph)}-${String(startInParagraph + TARGET.length)}`,
  );
  await sheet.getByRole('button', { name: '添加批注', exact: true }).click();
  await expect(sheet.getByText('范围批注', { exact: true })).toBeVisible();
  await sheet.getByRole('button', { name: '下划线', exact: true }).click();
  await sheet.getByLabel('笔记（可选）').fill(NOTE);
  await sheet.getByRole('button', { name: '保存', exact: true }).click();
  await expect(sheet).toBeHidden({ timeout: 10_000 });
}

test.beforeEach(async ({ page }) => {
  test.setTimeout(120_000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await interceptSource(page);
});

test('online novel saves the second repeated range with its exact chapter offsets, keeps it chapter-scoped and deletes it', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => {
    errors.push(error.message);
    console.error('[online-novel-annotations]', error.stack ?? error.message);
  });
  const { paragraphs, hitIndex, firstIndex, hitParagraph, first, second, startInParagraph } =
    expectations();

  await openFirstChapter(page);
  const content = readerContent(page);
  await expect(content).toBeVisible();
  await expect(readerParagraphs(page)).toHaveCount(paragraphs.length);

  // ── 1. 长按第二处重复文本 → 选段面板给出块内区间，且选段就是第二处那一句 ──
  const point = await pressPointOf(readerParagraphs(page).nth(hitIndex), TARGET);
  await page.mouse.move(point.x, point.y);
  await page.mouse.down();
  await page.waitForTimeout(900);
  await page.mouse.up();

  const selectionSheet = page.getByTestId('reader-selection-sheet');
  await expect(selectionSheet).toBeVisible({ timeout: 10_000 });
  await expect(selectionSheet.getByText('正文选段', { exact: true })).toBeVisible();
  await expect(selectionSheet.getByLabel('选中文字')).toHaveValue(hitParagraph);
  await expect(page.getByTestId('reader-selection-range')).toHaveText(
    `${String(startInParagraph)}-${String(startInParagraph + TARGET.length)}`,
  );
  await expect
    .poll(() =>
      selectionSheet
        .getByLabel('选中文字')
        .evaluate((input: HTMLTextAreaElement) => input.value.slice(input.selectionStart, input.selectionEnd)),
    )
    .toBe(TARGET);

  // ── 2. 保存「下划线 + 笔记」 ───────────────────────────────────────────────
  await selectionSheet.getByRole('button', { name: '添加批注', exact: true }).click();
  await expect(selectionSheet.getByText('范围批注', { exact: true })).toBeVisible();
  await selectionSheet.getByRole('button', { name: '下划线', exact: true }).click();
  await selectionSheet.getByLabel('笔记（可选）').fill(NOTE);
  await selectionSheet.getByRole('button', { name: '保存', exact: true }).click();
  await expect(selectionSheet).toBeHidden({ timeout: 10_000 });

  // ── 3. 划线只落在第二处，偏移是章节原文坐标 ───────────────────────────────
  const mark = content.locator('[data-reader-mark="underline"]');
  await expect(mark).toHaveCount(1);
  await expect(mark).toHaveText(TARGET);
  await expect(mark).toHaveAttribute('data-reader-mark-start', String(second));
  expect(second, '第二处偏移必须与第一处不同').not.toBe(first);
  await expect(
    readerParagraphs(page).nth(firstIndex).locator('[data-reader-mark]'),
    '第一处重复文本不得被划线',
  ).toHaveCount(0);

  // 落盘形状：桶键 = SHA-256(书 + "\0" + 章)，一条记录，坐标即章节偏移。
  const bucket = marksBucketKey(`online:xbookcn:${BOOK_ID}`, `${BOOK_ID}/1`);
  expect(JSON.parse(await page.evaluate((key) => window.localStorage.getItem(key), bucket) ?? '[]')).toEqual([
    {
      id: expect.any(String),
      start: second,
      end: second + TARGET.length,
      text: TARGET,
      note: NOTE,
      underline: true,
    },
  ]);

  // ── 4. 章作用域：同一份正文换章后不串味，回到本章仍在原位 ─────────────────
  await reader(page).getByRole('button', { name: /下一章/ }).click();
  await expect(readerChapterHeading(page)).toHaveText('010', { timeout: 15_000 });
  await expect(readerParagraphs(page)).toHaveCount(paragraphs.length);
  await expect(content.locator('[data-reader-mark]')).toHaveCount(0);
  await expect(reader(page).getByRole('button', { name: '范围批注', exact: true })).toHaveCount(0);

  await reader(page).getByRole('button', { name: /上一章/ }).click();
  await expect(readerChapterHeading(page)).toHaveText('001', { timeout: 15_000 });
  await expect(mark).toHaveCount(1);
  await expect(mark).toHaveAttribute('data-reader-mark-start', String(second));

  // ── 5. 一次词典动作：本地离线词典库为空 → 空态提示（不走网络） ───────────
  const dictionarySheet = page.getByTestId('reader-dictionary-sheet');
  await reader(page).getByRole('button', { name: '词典查词', exact: true }).click();
  await expect(dictionarySheet).toBeVisible({ timeout: 10_000 });
  await expect(dictionarySheet.getByText('词典查词', { exact: true })).toBeVisible();
  await expect(
    dictionarySheet.getByText('导入 StarDict、MDX 或 MOBI 词典后即可离线查看释义。', { exact: true }),
  ).toBeVisible();
  await expect(page.getByTestId('reader-dictionary-pane')).toHaveText('Lookup');
  await dictionarySheet.getByRole('button', { name: '关闭', exact: true }).click();
  await expect(dictionarySheet).toBeHidden({ timeout: 10_000 });

  // ── 6. 退出路由再进同一章：划线/笔记仍在原位 ──────────────────────────────
  await reader(page).getByRole('button', { name: '返回', exact: true }).click();
  await expect(page.locator('[data-route="comicChapters"]')).toBeVisible({ timeout: 10_000 });
  await chapterCard(page).click();
  await expect(mark).toHaveCount(1, { timeout: 20_000 });
  await expect(mark).toHaveAttribute('data-reader-mark-start', String(second));

  // ── 7. 删除后正文、入口与桶都清空 ────────────────────────────────────────
  const marksSheet = page.getByTestId('reader-online-marks-sheet');
  await reader(page).getByRole('button', { name: '范围批注', exact: true }).click();
  await expect(marksSheet).toBeVisible();
  await expect(marksSheet.getByText(TARGET, { exact: true })).toBeVisible();
  await expect(marksSheet.getByText(NOTE, { exact: true })).toBeVisible();
  await marksSheet.getByRole('button', { name: '删除', exact: true }).click();
  await expect(marksSheet.getByText(TARGET, { exact: true })).toHaveCount(0);
  await expect(marksSheet.getByText(NOTE, { exact: true })).toHaveCount(0);
  await page.getByTestId('reader-sheet-scrim').last().click({ position: { x: 4, y: 4 } });
  await expect(marksSheet).toBeHidden({ timeout: 10_000 });
  await expect(mark).toHaveCount(0);
  await expect(reader(page).getByRole('button', { name: '范围批注', exact: true })).toHaveCount(0);
  expect(await page.evaluate((key) => window.localStorage.getItem(key), bucket)).toBe('[]');

  expect(errors).toEqual([]);
});

test('online novel jumps back to the annotated paragraph from the marks list', async ({ page }) => {
  const { hitIndex, startInParagraph } = expectations();
  await openFirstChapter(page);
  await saveUnderlineOnSecondOccurrence(page, hitIndex, startInParagraph);

  const content = readerContent(page);
  const mark = content.locator('[data-reader-mark="underline"]');
  await expect(mark).toHaveAttribute('data-reader-mark-start', String(expectations().second));

  // 回到本章开头：批注在 1570 字处，视口里必然看不到它。
  await page.evaluate(() => {
    window.scrollTo(0, 0);
    document.querySelector('.reader-content--novel-online')?.scrollTo({ top: 0 });
  });
  await expect(mark).not.toBeInViewport();

  // Kotlin `listState.scrollToItem(index + 1)`（`NovelReaderScreen.kt:353-356`）：
  // 点条目要把正文带到那条批注所在的段。这里不写死滚动实现（容器 / 文档都行），
  // 只断言用户看得见的结果。
  const marksSheet = page.getByTestId('reader-online-marks-sheet');
  await reader(page).getByRole('button', { name: '范围批注', exact: true }).click();
  await expect(marksSheet).toBeVisible();
  await marksSheet.getByRole('button', { name: new RegExp(NOTE) }).click();
  await expect(marksSheet).toBeHidden({ timeout: 10_000 });

  await expect
    .poll(
      () =>
        mark.evaluate((node) => {
          const rect = node.getBoundingClientRect();
          return rect.bottom > 0 && rect.top < window.innerHeight;
        }),
      {
        message: '点「范围批注」条目后，正文必须滚到那条批注所在的段落（Kotlin listState.scrollToItem）',
        timeout: 10_000,
      },
    )
    .toBe(true);
});
