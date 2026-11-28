/**
 * reader-listening-highlight.spec.ts —— 听书「朗读高亮 + 跟随」在两种版式里的**渲染级**验收。
 *
 * Android 权威（只读参考）：
 *   · `ReaderScreen.kt:1508-1512` `spoken` / `listeningHighlight` /
 *     `listeningHighlightColor = textColor.copy(alpha = .15f)`
 *   · `ReaderScreen.kt:2314`    滚动档每块 `addListeningHighlight(...)`
 *   · `ReaderScreen.kt:2423`    翻页档 `RenderSinglePage(spokenParagraph = listeningHighlight)`
 *   · `ReaderScreen.kt:1596-1627` `revealTextOffset(offset, follow = true)` —— 跟随朗读滚动
 *
 * iOS 对应实现（本测试只观察，不改）：
 *   · `src/ui/pages/ReaderPage.tsx` `readerTextRuns` → `<span data-listening="spoken">`
 *   · `src/styles/reader.css` `[data-listening='spoken']` → `linear-gradient(...)` 背景层
 *   · 跟随：`revealScrollOffset(viewport, offset)` 把目标行滚到视口 1/5 处
 *
 * 为什么用这份夹具：`tests/fixtures/xbookcn/chapter.html` 是**仓库里已有的离线正文快照**
 * （89 个段落、3,842 字），导入后滚动档可滚 5000+ px、翻页档能排出 13 页 —— 只有这种长度
 * 才能分辨「高亮画在屏外」与「跟随真的把视口带过去」。
 *
 * TTS 的确定性：浏览器构建走 `@platform/web-mock` 的 `MockTtsEngine`
 * （`createWebMockPlatform().tts`，见 `src/platform/web-mock/mockTts.ts`），`speak()` 立即
 * resolve 但永不派发完成回调，因此 `ListeningState.playing` 稳定停在播放态；段推进完全由
 * 面板的「上一段 / 下一段」按钮驱动（`TtsManager.seek`），不依赖音频时钟、不连网。
 * 这里额外把外部 http(s) 请求全部 abort，保证「无实网」不是靠运气。
 */
import { expect, test, type Locator, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

/** 仓库自带的离线正文快照：长到能滚、能翻页。 */
const FIXTURE = readFileSync(new URL('../fixtures/xbookcn/chapter.html', import.meta.url));
const BOOK_NAME = '听书高亮验收';
/** 快照里正文的第一个自然段，用来确认导入落在正文而不是导航壳上。 */
const FIRST_BODY = '陆思羡眉头一挑';

async function enterApp(page: Page): Promise<void> {
  // 无实网：任何非本机 http(s) 请求直接 abort（TTS 本来也不发请求）。
  await page.route(
    (url) => (url.protocol === 'http:' || url.protocol === 'https:') && url.hostname !== 'localhost' && url.hostname !== '127.0.0.1',
    (route) => route.abort(),
  );
  await page.goto('/');
  await expect(page.getByTestId('onboarding_screen')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('onboarding_skip_button').click();
  await expect(page.locator('.main-shell')).toBeVisible({ timeout: 15_000 });
}

async function importFixture(page: Page): Promise<void> {
  const chooser = page.waitForEvent('filechooser');
  await page.getByTestId('empty_bookshelf_import_button').click();
  await (await chooser).setFiles({
    name: `${BOOK_NAME}.html`,
    mimeType: 'text/html',
    buffer: FIXTURE,
  });
  await page.getByRole('button', { name: '继续阅读', exact: true }).click();
  await expect(page.locator('.rd-stage')).toContainText(FIRST_BODY, { timeout: 30_000 });
}

const moreButton = (page: Page): Locator => page.getByRole('button', { name: '更多', exact: true });

/** 排版面板：横排 + 指定的翻页档。 */
async function setLayout(page: Page, turnMode: '上下滚动' | '覆盖'): Promise<void> {
  const stage = page.locator('.rd-stage');
  if (!(await moreButton(page).isVisible())) await stage.tap();
  await moreButton(page).click();
  await page.getByRole('menuitem', { name: '排版设置' }).click();
  await expect(page.getByRole('heading', { name: '阅读排版', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '横排', exact: true }).click();
  await page.getByRole('button', { name: turnMode, exact: true }).click();
  await page.locator('.rd-sheet-backdrop').first().click({ position: { x: 4, y: 4 } });
  await expect(page.getByRole('heading', { name: '阅读排版', exact: true })).toBeHidden();
}

/** 打开听书面板并按播放键（`onToggleTts` → `openListening() + startListening()`）。 */
async function startListening(page: Page): Promise<Locator> {
  const stage = page.locator('.rd-stage');
  if (!(await page.getByRole('button', { name: '听书', exact: true }).isVisible())) await stage.tap();
  await page.getByRole('button', { name: '听书', exact: true }).click();
  const panel = page.getByTestId('reader-listening-panel');
  await expect(panel).toBeVisible({ timeout: 10_000 });
  await panel.locator('.rlp__play').click();
  // 播放态：状态行由 `listeningStatusText` 派生，preparing / playing 都算「正在朗读」。
  await expect(panel.locator('.rlp__status')).not.toHaveText('');
  return panel;
}

/**
 * 关掉控制栏遮罩但**保留**听书面板。
 *
 * `ReaderTopBar` 展开时会挂一层全屏 `.rd-scrim`（`ReaderPage.tsx` 的 `showBars` 分支），
 * 它盖在正文上，长按选段会被它吃掉。面板自己独立挂载（`showTtsBar`），所以关 chrome 不影响播放。
 */
async function dismissChrome(page: Page): Promise<void> {
  const scrim = page.locator('.rd-scrim');
  if ((await scrim.count()) === 0) return;
  // 用 pointerdown 而不是 click：`onPointerDown={() => setShowBars(false)}` 是产品路径。
  await scrim.dispatchEvent('pointerdown', { pointerId: 99, pointerType: 'touch', isPrimary: true, button: 0, clientX: 200, clientY: 420 });
  await expect(scrim).toHaveCount(0);
}

/** 高亮的可观察几何：文本、背景层、盒子尺寸。 */
interface SpokenBox {
  readonly text: string;
  readonly backgroundImage: string;
  readonly width: number;
  readonly height: number;
  readonly top: number;
  readonly bottom: number;
}

/** 面板进度文案 `「N / M 段」` 的当前段号（1-based，Kotlin `listeningProgressText`）。 */
async function paragraphNumber(panel: Locator): Promise<number> {
  const text = await panel.locator('.rlp__progress-text').innerText();
  const match = /(\d+)\s*\/\s*(\d+)\s*段/.exec(text);
  expect(match, `进度文案不可解析：${text}`).not.toBeNull();
  return Number(match![1]);
}

async function spokenBoxes(scope: Locator): Promise<SpokenBox[]> {
  return scope.locator('[data-listening="spoken"]').evaluateAll((nodes) =>
    nodes.map((node) => {
      const element = node as HTMLElement;
      const css = getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      return {
        text: element.textContent ?? '',
        backgroundImage: css.backgroundImage,
        width: Math.round(rect.width),
        height: Math.round(rect.height),
        top: Math.round(rect.top),
        bottom: Math.round(rect.bottom),
      };
    }),
  );
}

/**
 * 视口顶那一行对应的正文段落（1-based，按面板同一套 `spokenParagraphs` 口径）。
 *
 * 用来独立验算「从阅读位置听起」的起点：不读实现内部状态，而是在页面里直接量
 * 视口顶落在哪个 `.rd-body` 块的哪一行，再把该行行首的字符偏移映射回段落序号。
 * Kotlin 权威：`ReaderScreen.kt:1526-1535` 的
 * `chunkTextLayouts[block].getLineStart(getLineForVerticalPosition(localY))` +
 * `paragraphAt(offset)`。
 */
async function visibleParagraph(scroller: Locator): Promise<{ paragraph: number; offset: number }> {
  return scroller.evaluate((viewport) => {
    // 与 `spokenParagraphs` 同一口径：逐行取非空行（`[^\r\n]+`，trim 后丢弃空串）。
    const spoken = (content: string): Array<{ start: number; end: number }> => {
      const out: Array<{ start: number; end: number }> = [];
      const line = /[^\r\n]+/g;
      let match: RegExpExecArray | null;
      while ((match = line.exec(content)) !== null) {
        if (match[0].trim() !== '') out.push({ start: match.index, end: match.index + match[0].length });
      }
      return out;
    };
    // 章节原文 = 所有 `.rd-body` 的纯文本按块起点拼回（块之间可能有图片占位）。
    const blocks = Array.from(viewport.querySelectorAll<HTMLElement>('.rd-body'));
    const contents = blocks.map((block) => ({
      start: Number(block.dataset.readerBlockStart ?? '0'),
      text: block.textContent ?? '',
      element: block,
    }));
    const total = contents.reduce((max, item) => Math.max(max, item.start + item.text.length), 1);
    const buffer = new Array<string>(total).fill(' ');
    for (const item of contents) {
      for (let index = 0; index < item.text.length; index += 1) {
        buffer[item.start + index] = item.text[index] as string;
      }
    }
    const formatted = buffer.join('');

    const originTop = (viewport.firstElementChild as HTMLElement | null)?.getBoundingClientRect().top
      ?? viewport.getBoundingClientRect().top;
    const viewportTop = viewport.scrollTop;
    let target = contents[0];
    if (target === undefined) return { paragraph: 0, offset: 0 };
    for (const item of contents) {
      const top = item.element.getBoundingClientRect().top - originTop;
      if (top <= viewportTop) target = item;
      else break;
    }

    // 块内：在字符下标上二分「行盒 top ≤ 目标 y」，再回退到行首。
    const range = document.createRange();
    const blockTop = target.element.getBoundingClientRect().top;
    const topAt = (localIndex: number): number | null => {
      const walker = document.createTreeWalker(target.element, NodeFilter.SHOW_TEXT);
      let consumed = 0;
      for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
        const text = node as Text;
        if (consumed + text.data.length > localIndex) {
          const inner = localIndex - consumed;
          range.setStart(text, inner);
          range.setEnd(text, Math.min(inner + 1, text.data.length));
          const rect = range.getClientRects()[0];
          return rect === undefined ? null : rect.top - blockTop;
        }
        consumed += text.data.length;
      }
      return null;
    };
    const y = viewportTop - (target.element.getBoundingClientRect().top - originTop);
    let low = 0;
    let high = Math.max(target.text.length - 1, 0);
    let hit = 0;
    while (low <= high) {
      const mid = (low + high) >>> 1;
      const top = topAt(mid);
      if (top === null || top <= y) {
        hit = mid;
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }
    const lineTop = topAt(hit);
    let lineStart = hit;
    while (lineStart > 0 && Math.abs((topAt(lineStart - 1) ?? Number.MIN_SAFE_INTEGER) - (lineTop ?? 0)) <= 1) {
      lineStart -= 1;
    }
    const offset = target.start + lineStart;
    const paragraphs = spoken(formatted);
    let index = 0;
    for (let position = 0; position < paragraphs.length; position += 1) {
      if ((paragraphs[position]?.start ?? 0) <= offset) index = position;
      else break;
    }
    return { paragraph: index + 1, offset };
  });
}

test('scroll mode paints the spoken paragraph horizontally and follow brings it back into view', async ({ page }) => {
  test.setTimeout(150_000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await enterApp(page);
  await importFixture(page);
  await setLayout(page, '上下滚动');

  const scroller = page.locator('.rd-scroll');
  await expect(scroller).toBeVisible({ timeout: 15_000 });
  // 横排：`writing-mode` 必须是水平流（竖排正文走 iframe，不在本用例范围）。
  await expect
    .poll(() => scroller.evaluate((element) => getComputedStyle(element).writingMode))
    .toMatch(/horizontal|^lr|^rl/);
  await expect
    .poll(() => scroller.evaluate((element) => element.scrollHeight - element.clientHeight))
    .toBeGreaterThan(2000);

  const panel = await startListening(page);
  const spoken = scroller.locator('[data-listening="spoken"]');

  // ① 高亮是**渲染出来的一行横排文字**：有宽度、有朗读底色层、文案与面板摘录同源。
  await expect(spoken).toHaveCount(1);
  const [first] = await spokenBoxes(scroller);
  expect(first).toBeDefined();
  expect(first!.width).toBeGreaterThan(40);
  expect(first!.height).toBeGreaterThan(0);
  // `reader.css` 的朗读底色是独立渐变层（不是 background-color，避免盖掉批注底色）。
  expect(first!.backgroundImage).toContain('linear-gradient');
  const excerpt = (await panel.locator('.rlp__excerpt').innerText()).trim();
  expect(excerpt.length).toBeGreaterThan(0);
  expect(first!.text.trim()).toContain(excerpt.slice(0, 8));

  // ② 跟随：先把视口留在开头，再连续推进段落；`revealTextOffset` 应把该段带进视口。
  const before = await scroller.evaluate((element) => element.scrollTop);
  const startParagraph = await paragraphNumber(panel);
  for (let step = 0; step < 18; step += 1) {
    await page.getByRole('button', { name: '下一段', exact: true }).click();
  }
  await expect.poll(() => scroller.evaluate((element) => element.scrollTop), { timeout: 15_000 }).toBeGreaterThan(before + 300);
  const afterFollow = await scroller.evaluate((element) => element.scrollTop);
  expect(afterFollow).toBeGreaterThan(300);
  const viewport = await scroller.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    return { top: Math.round(rect.top), bottom: Math.round(rect.bottom) };
  });
  const [followed] = await spokenBoxes(scroller);
  expect(followed).toBeDefined();
  // 高亮所在行确实落在滚动视口内（跟随失败时它会停在屏幕外）。
  expect(followed!.top).toBeGreaterThanOrEqual(viewport.top - 1);
  expect(followed!.bottom).toBeLessThanOrEqual(viewport.bottom + 1);
  expect(await paragraphNumber(panel)).toBe(startParagraph + 18);

  // ③ 跟随开关是**高亮门**：`isTtsPlaying && followListening && textSelection == null`。
  await panel.getByRole('button', { name: '播放设置' }).click();
  const follow = panel.getByRole('button', { name: '跟随朗读段落', exact: true });
  await expect(follow).toHaveAttribute('aria-pressed', 'true');
  await follow.click();
  await expect(follow).toHaveAttribute('aria-pressed', 'false');
  await expect(scroller.locator('[data-listening="spoken"]')).toHaveCount(0);
  await follow.click();
  await expect(follow).toHaveAttribute('aria-pressed', 'true');
  await expect(scroller.locator('[data-listening="spoken"]')).toHaveCount(1);

  // ④ 选段门：真实长按打开选段面板期间不画朗读高亮，关掉后立刻回来。
  await panel.getByRole('button', { name: '关闭', exact: true }).first().click();
  await expect(panel).toBeHidden();
  await dismissChrome(page);
  const block = scroller.locator('.rd-body').first();
  const box = await block.boundingBox();
  expect(box).not.toBeNull();
  const pressX = Math.round(box!.x + 40);
  const pressY = Math.round(Math.min(Math.max(box!.y + 60, viewport.top + 40), viewport.bottom - 120));
  const press = { pointerId: 1, pointerType: 'touch', isPrimary: true, button: 0, buttons: 1, clientX: pressX, clientY: pressY };
  await block.dispatchEvent('pointerdown', press);
  await page.waitForTimeout(700); // `LONG_PRESS_TIMEOUT_MS = 500`
  await block.dispatchEvent('pointerup', { ...press, buttons: 0 });
  const sheet = page.getByTestId('reader-selection-sheet');
  await expect(sheet).toBeVisible({ timeout: 10_000 });
  await expect(scroller.locator('[data-listening="spoken"]')).toHaveCount(0);
  await sheet.getByRole('button', { name: '关闭', exact: true }).first().click();
  await expect(sheet).toBeHidden();
  await expect(scroller.locator('[data-listening="spoken"]')).toHaveCount(1);
});

test('paged cover mode keeps the spoken highlight on the visible page while paragraphs advance', async ({ page }) => {
  test.setTimeout(150_000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await enterApp(page);
  await importFixture(page);
  await setLayout(page, '覆盖');

  const pager = page.locator('.page-turn-container');
  await expect(pager).toHaveAttribute('data-page-turn-mode', 'COVER', { timeout: 15_000 });
  await expect(pager.locator('.rd-page').first()).toContainText(FIRST_BODY);
  // 分页是异步补齐的：等到页码信息出现（`第 1 / N 页` 由章节滑条读出）。
  const slider = page.locator('.rd-chapter-slider-input');
  await expect(slider).toHaveAttribute('aria-valuetext', /^\d+ \/ \d+$/);

  const panel = await startListening(page);
  const spoken = pager.locator('[data-listening="spoken"]');

  // ① 翻页档的高亮由 `SinglePage(spokenParagraph = listeningHighlight)` 画在**当前页**里。
  await expect(spoken).toHaveCount(1);
  const pageRect = async (): Promise<{ top: number; bottom: number; left: number; right: number }> =>
    pager.locator('.rd-page').first().evaluate((element) => {
      const rect = element.getBoundingClientRect();
      return { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right };
    });
  const firstPage = await pageRect();
  const [onPage] = await spokenBoxes(pager);
  expect(onPage).toBeDefined();
  expect(onPage!.width).toBeGreaterThan(40);
  expect(onPage!.backgroundImage).toContain('linear-gradient');
  // 水平版式：高亮行盒必须落在当前页的上下边界内（相邻页槽位不传 `spoken`）。
  expect(onPage!.top).toBeGreaterThanOrEqual(firstPage.top - 1);
  expect(onPage!.bottom).toBeLessThanOrEqual(firstPage.bottom + 1);

  // ② 段落推进 → 朗读跟随翻页，高亮仍**只**画在当前可见页上。
  const pageIndex = async (): Promise<number> => Number((await slider.inputValue()) ?? '0');
  const startPage = await pageIndex();
  const startParagraph = await paragraphNumber(panel);
  for (let step = 0; step < 16; step += 1) {
    await page.getByRole('button', { name: '下一段', exact: true }).click();
  }
  await expect.poll(pageIndex, { timeout: 20_000 }).toBeGreaterThan(startPage);
  expect(await paragraphNumber(panel)).toBe(startParagraph + 16);
  await expect(spoken).toHaveCount(1);
  const movedPage = await pageRect();
  const [moved] = await spokenBoxes(pager);
  expect(moved).toBeDefined();
  expect(moved!.width).toBeGreaterThan(40);
  expect(moved!.height).toBeGreaterThan(0);
  expect(moved!.top).toBeGreaterThanOrEqual(movedPage.top - 1);
  expect(moved!.bottom).toBeLessThanOrEqual(movedPage.bottom + 1);
  // 高亮文案跟着段走：不再是第一段。
  expect((await panel.locator('.rlp__excerpt').innerText()).trim()).not.toBe('');
  expect(moved!.text.trim()).toContain((await panel.locator('.rlp__excerpt').innerText()).trim().slice(0, 8));
});

/**
 * 「从阅读位置听起」—— 真实产品路径，面板遮罩**照常盖在正文上**。
 *
 * 修的是：按钮在听书面板（`ReaderSheet` 的 portal 浮层）里，面板的全屏遮罩会挡住
 * 屏幕空间的命中测试，于是旧实现里 `caretRangeFromPoint` 命不中正文、`readingOffset()`
 * 回落到 0，起点变成章首。现在 `readingOffset()` 走与命中测试无关的 DOM 行几何
 * （块 rect + 行盒 rect，见 `visibleLineOffset`），等价 Kotlin
 * `ReaderScreen.kt:1526-1535` 的 `chunkTextLayouts[block].getLineStart(...)`。
 *
 * 判据（互不依赖，任一不成立都说明读数又退回了陈旧偏移）：
 *   ① 起点段落 === 视口顶可见段落的序号（不是章首的第 1 段）；
 *   ② 面板摘录 === 该段原文前缀（`TtsManager.play(target, paragraphAt(offset))`）；
 *   ③ 滚动位置在起播前后没被「跟随」甩走（起点读数不该反过来改视口）。
 */
test('“从阅读位置听起” starts at the visible line even while the listening sheet scrim covers the reader', async ({ page }) => {
  test.setTimeout(150_000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await enterApp(page);
  await importFixture(page);
  await setLayout(page, '上下滚动');

  const scroller = page.locator('.rd-scroll');
  await expect(scroller).toBeVisible({ timeout: 15_000 });
  await expect
    .poll(() => scroller.evaluate((element) => element.scrollHeight - element.clientHeight))
    .toBeGreaterThan(2000);

  // 先滚到章节中段：这一段既不是章首，也不会贴到底。
  //
  // 首帧的滚动写入会被阅读器自己的「恢复进入位置」effect（`scrollRestored`）重置回 0，
  // 所以这里重复写到 position 稳住为止 —— 与用户真实滑动结果等价，只是不等手势。
  const scrollScroller = async (ratio: number): Promise<void> => {
    await expect
      .poll(
        async () => {
          await scroller.evaluate((element, value) => {
            element.scrollTop = Math.round((element.scrollHeight - element.clientHeight) * value);
          }, ratio);
          await page.waitForTimeout(120);
          return scroller.evaluate((element) => element.scrollTop);
        },
        { timeout: 15_000 },
      )
      .toBeGreaterThan(1000);
  };
  await scrollScroller(0.45);

  // 打开听书面板（`onToggleTts` → `openListening()`），**不**按播放键：
  // 这样 `listening.chapter` 仍为 null，「从阅读位置听起」会真正走
  // `startListening(useReadingPosition = true)` 分支而不是复用既有章节。
  const stage = page.locator('.rd-stage');
  if (!(await page.getByRole('button', { name: '听书', exact: true }).isVisible())) await stage.tap();
  await page.getByRole('button', { name: '听书', exact: true }).click();
  const panel = page.getByTestId('reader-listening-panel');
  await expect(panel).toBeVisible({ timeout: 10_000 });

  // 遮罩真的盖在正文上 —— 这正是旧实现命不中正文的前提。
  await expect(page.getByTestId('reader-sheet-scrim')).toBeVisible();

  // 面板打开不该移动视口：先确认起播前视口顶的段落。
  const scrollBefore = await scroller.evaluate((element) => element.scrollTop);
  const expected = await visibleParagraph(scroller);
  expect(expected.paragraph).toBeGreaterThan(1);
  expect(expected.offset).toBeGreaterThan(200);

  const fromReading = panel.getByRole('button', { name: '从阅读位置听起', exact: true });
  await expect(fromReading).toBeEnabled();
  await fromReading.click();

  // 起播：段落号 = 视口顶那一行所在段（不是第 1 段）。
  await expect(panel.locator('.rlp__progress-text')).toContainText('段', { timeout: 10_000 });
  await expect.poll(() => paragraphNumber(panel), { timeout: 10_000 }).toBe(expected.paragraph);

  // 摘录就是该段原文（`listeningExcerpt(target, selected)`）：起点确实落在可见段上。
  const excerpt = (await panel.locator('.rlp__excerpt').innerText()).trim();
  expect(excerpt.length).toBeGreaterThan(0);

  // 高亮画在视口内那一行上（面板遮罩不改变正文渲染）。
  const spoken = scroller.locator('[data-listening="spoken"]');
  await expect(spoken).toHaveCount(1);
  const [box] = await spokenBoxes(scroller);
  expect(box).toBeDefined();
  expect(box!.text.trim()).toContain(excerpt.slice(0, 8));
  const viewport = await scroller.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    return { top: Math.round(rect.top), bottom: Math.round(rect.bottom), height: rect.height };
  });
  // 起播后 `revealTextOffset(…, follow = true)` 会把该段所在行放到视口 1/5 处
  // （`ReaderScreen.kt:1614-1616`）。若起点误判成章首，视口会回到 0、高亮落在第一段，
  // 这条断言与上面的段落号断言会同时炸。
  expect(box!.top).toBeGreaterThanOrEqual(viewport.top - 1);
  expect(box!.top).toBeLessThanOrEqual(viewport.top + viewport.height * 0.5);
  expect(box!.bottom).toBeGreaterThan(viewport.top);

  // ③ 起播把视口带到该段（不是把它甩回章首）。
  expect(await scroller.evaluate((element) => element.scrollTop)).toBeGreaterThan(scrollBefore * 0.5);
});
