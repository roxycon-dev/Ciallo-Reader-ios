import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

/**
 * Novel 滚动位置的真实落库 / 重开验收（对照 Android `ReaderScreen.kt` 的
 * `DisposableEffect` 兜底保存 + `entryPosition.scrollOffset` 恢复）。
 *
 * 背景：审计（audit-novel-position-runtime）指出滚动档的恢复是**一次性**
 * `scrollElementTo(scrollRef, { top: entryPosition.offset })`，若恢复瞬间布局还没长到
 * 保存时的 `scrollHeight`，浏览器会把 `scrollTop` 夹紧到当时的 `max`，之后不再纠正
 * —— 位置就永久偏浅。这条用例就是来钉住这个行为的：
 *
 *   1. 导入合成的长 TXT（正文复用 `parity/fixtures/readingRoundTrip.txt` 的句子，
 *      后面拼上 `第N段正文1-0NN节` 唯一行标记，保证「锚点」可被 Range 几何定位）；
 *   2. 进 横排 + 上下滚动，滚到本章 62%；
 *   3. 等过 1.5s 滚动防抖 + 400ms `ProgressSaveCoordinator` 落库窗口；
 *   4. 走真实顶栏「返回」退到书架（触发 unmount flush），再导入第二本书强制
 *      `loadLibrary()` 重新读库（这样书架数据只能来自 DB，而不是页面里残留的 store）；
 *   5. 从书架**卡片**（不是 hero 的「继续阅读」）重开，用逐帧采样确认第一帧起
 *      `scrollTop` 就等于保存值、且之后没有任何下调（夹紧），并用文本行锚点确认
 *      视口顶仍是同一行；
 *   6. 控制组：另一本书必须从 0 打开，证明恢复的是「这本书自己的数据」。
 *
 * 另外记录（不失败）本预览宿主的存储语义：Web 预览用的是 `web-mock` 的内存
 * DB，`page.reload()` 相当于「换了个新设备」，书库本身都不在了 —— 所以这里的
 * 「重开」只能是同一文档内的路由重开，不能拿它冒充真机冷启动。这条用例在结尾
 * 把这件事作为断言钉住（`hasShelf === false`），免得以后有人误以为已覆盖冷启动。
 */

const FIXTURE = readFileSync(new URL('../../parity/fixtures/readingRoundTrip.txt', import.meta.url), 'utf8');
/** 正文句子（去掉原 fixture 的章节标题行，标题由本用例自己生成）。 */
const SENTENCES = FIXTURE.split(/\r?\n/)
  .map((line) => line.trim())
  .filter((line) => line !== '' && !/^第[0-9一二三四五六七八九十]+章/.test(line));
const TITLE = '长卷滚动锚点';
const CONTROL_TITLE = '短册对照';
/** 第二条用例（防抖到点前退出竞态）自己的一套书名，避免与上面的用例互相干扰。 */
const RACE_TITLE = '长卷退出竞态';
const RACE_CONTROL_TITLE = '竞态对照册';
const HEADINGS = ['第一章 长卷', '第二章 长卷'];
const BOOK = HEADINGS.map((heading, chapter) => [
  heading,
  ...Array.from({ length: 120 }, (_, index) =>
    `${SENTENCES[index % SENTENCES.length]}第${String(index + 1)}段正文${String(chapter + 1)}-${String(index + 1).padStart(3, '0')}节`),
].join('\n')).join('\n');

/** 行标记：`第N段正文C-NNN节`（同一章里唯一，跨章也不同）。 */
const MARKER = /第\d+段正文\d-\d{3}节/;

async function enterApp(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.getByTestId('onboarding_screen')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('onboarding_skip_button').click();
  await expect(page.locator('.main-shell')).toBeVisible({ timeout: 15_000 });
}

/** 空书架与有书架时的导入入口不是同一个按钮，两者都走生产 `importLocalBook`。 */
async function importTxt(page: Page, name: string, text: string): Promise<void> {
  const chooser = page.waitForEvent('filechooser');
  const empty = page.getByTestId('empty_bookshelf_import_button');
  if (await empty.count() > 0) await empty.click();
  else await page.locator('.home-shelf').getByRole('button', { name: '导入新书', exact: true }).click();
  await (await chooser).setFiles({ name: `${name}.txt`, mimeType: 'text/plain', buffer: Buffer.from(text, 'utf8') });
  await expect(page.getByText(name, { exact: true }).first()).toBeVisible({ timeout: 30_000 });
}

interface ScrollView {
  /** 滚动容器的 `scrollTop`（px，四舍五入）。 */
  top: number;
  /** 可滚动范围 `scrollHeight - clientHeight`。 */
  max: number;
  /** 视口顶所在那一行的行标记；拿不到就当 null（不算通过）。 */
  marker: string | null;
  /** 行标记顶边相对视口顶的偏移，重开后应与退出前同号同量级。 */
  dy: number | null;
}

/**
 * 「可见锚点」按**行盒几何**取，不用 `caretRangeFromPoint`：
 * 滚动正文只有一个 `.rd-body`（`scrollReaderBlocks` 把整章并成一块），
 * 所以块级 `data-reader-block-start` 在这条用例里恒为 "0"，没有区分度。
 */
async function scrollView(page: Page, selector = '.rd-scroll'): Promise<ScrollView> {
  return page.locator(selector).evaluate((el, pattern) => {
    const host = el.getBoundingClientRect();
    const metrics = {
      top: Math.round(el.scrollTop),
      max: Math.round(el.scrollHeight - el.clientHeight),
    };
    // 整章正文是**一个**文本节点（`scrollReaderBlocks` 只产出一个 `.rd-body`），
    // 所以必须把节点里的每个标记都试一遍，`exec` 只拿到第一处。
    const matcher = new RegExp(pattern, 'g');
    const range = document.createRange();
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      const text = (node as Text).data;
      for (let match = matcher.exec(text); match !== null; match = matcher.exec(text)) {
        range.setStart(node, match.index);
        range.setEnd(node, match.index + match[0].length);
        const rect = range.getClientRects()[0];
        if (rect === undefined || rect.bottom <= host.top + 1) continue;
        return { ...metrics, marker: match[0], dy: Math.round(rect.top - host.top) };
      }
    }
    return { ...metrics, marker: null, dy: null };
  }, MARKER.source);
}

/** 顶栏收起时点正文会把工具条拉出来；已在工具条里就别再点。 */
async function backToShelf(page: Page): Promise<void> {
  const back = page.getByRole('button', { name: '返回', exact: true });
  if (!(await back.isVisible())) {
    const scrim = page.locator('.rd-scrim');
    if (await scrim.isVisible()) await scrim.click({ force: true });
    await page.locator('.rd-stage').tap({ position: { x: 200, y: 400 } });
  }
  await expect(back).toBeVisible({ timeout: 10_000 });
  await back.click();
  await expect(page.locator('.main-shell')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('.rd-scroll')).toHaveCount(0);
}

/** 书架默认是 3D 档；「切换列表」只在 3D 档存在（列表档的同一按钮是「切换 3D」）。 */
async function showCards(page: Page): Promise<void> {
  const toList = page.getByRole('button', { name: '切换列表', exact: true });
  if (await toList.count() > 0) await toList.click();
  await expect(page.locator('.hp-book-card').first()).toBeVisible({ timeout: 15_000 });
}

test('scrolled novel position survives a real DB reload and reopens at the same line', async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));

  await enterApp(page);
  await importTxt(page, TITLE, BOOK);
  await page.getByRole('button', { name: '继续阅读', exact: true }).click();
  const stage = page.locator('.rd-stage');
  await expect(stage).toContainText('第1段正文1-001节', { timeout: 20_000 });

  // 横排 + 上下滚动（真实排版面板，不是注入 CSS）。
  const more = page.getByRole('button', { name: '更多', exact: true });
  if (!(await more.isVisible())) await stage.tap();
  await more.click();
  await page.getByRole('menuitem', { name: '排版设置' }).click();
  const typography = page.getByRole('heading', { name: '阅读排版', exact: true });
  await expect(typography).toBeVisible();
  await page.getByRole('button', { name: '横排', exact: true }).click();
  await page.getByRole('button', { name: '上下滚动', exact: true }).click();
  await page.locator('.rd-sheet-backdrop').filter({ has: typography }).click({ position: { x: 4, y: 4 } });
  const scroller = page.locator('.rd-scroll');
  await expect(scroller).toBeVisible({ timeout: 15_000 });
  // 关掉工具条，否则遮罩会挡住正文里的指针手势（滚动容器本身仍可编程滚动）。
  const scrim = page.locator('.rd-scrim');
  if (await scrim.isVisible()) await scrim.click({ force: true });
  await expect(scrim).toHaveCount(0);

  // 移动 WebKit 没有 `mouse.wheel`（Playwright 直接抛 "not supported"），
  // 合成 touch 手势也只会拖动原生滚动而不改变 `scrollTop` 的可观测落点，
  // 所以这里用与产品同一套坐标：容器 `scrollTop`。
  const maxScroll = await scroller.evaluate((el) => Math.round(el.scrollHeight - el.clientHeight));
  expect(maxScroll, '合成长章必须真的可以滚动').toBeGreaterThan(1200);
  const target = Math.round(maxScroll * 0.62);
  await scroller.evaluate((el, top) => { el.scrollTop = top; }, target);
  // 0.62 处离底部还有距离，正文高度不会再变；仍然再写一次，抵消
  // `rd-chapter-entry` 入场动画结束那一拍可能带来的 `scrollHeight` 抖动。
  await page.waitForTimeout(220);
  await scroller.evaluate((el, top) => { el.scrollTop = Math.max(el.scrollTop, top); }, target);
  // 1.5s 滚动防抖（`SCROLL_SAVE_DEBOUNCE_MS`）+ 400ms `ProgressSaveCoordinator`。
  await page.waitForTimeout(2400);
  const saved = await scrollView(page);
  expect(saved.top, '深滚之后位置必须保持住而不是被入场动画拉回顶部').toBeGreaterThan(target - 40);
  expect(saved.marker, '视口顶必须落在某一条行标记上').not.toBeNull();

  await backToShelf(page);

  // 再导入一本对照书：`importLocalBook` 结束会 `loadLibrary()`，书架数据整体
  // 重新从 DB 读一遍 —— 页面里残留的 store 值会被覆盖，重开后拿到的只能是落库值。
  await importTxt(page, CONTROL_TITLE, '第一章 短册\n只有一行正文。');
  await page.waitForTimeout(1200);
  await showCards(page);
  const cards = page.locator('.hp-book-card');
  await expect(cards).toHaveCount(2);

  // 采样器在点击之前装好：恢复发生在首个 layout 之后的那一帧，
  // 只靠事后 `evaluate` 会漏掉「先到位、后被夹紧」这种一次性的偏差。
  await page.evaluate(() => {
    const frames: Array<{ at: number; top: number; max: number }> = [];
    (window as unknown as { __readerFrames: typeof frames }).__readerFrames = frames;
    const started = performance.now();
    const tick = (): void => {
      const element = document.querySelector<HTMLElement>('.rd-scroll');
      if (element !== null) {
        frames.push({
          at: Math.round(performance.now() - started),
          top: Math.round(element.scrollTop),
          max: Math.round(element.scrollHeight - element.clientHeight),
        });
      }
      if (performance.now() - started < 3000) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await cards.filter({ hasText: TITLE }).click();
  await expect(page.locator('.rd-scroll')).toBeVisible({ timeout: 20_000 });
  // 章节头就在滚动内容里；顶栏标题只有工具条展开时才存在，别去等它。
  await expect(page.locator('.rd-chapter-heading')).toHaveText(HEADINGS[0] ?? '', { timeout: 20_000 });
  await page.waitForTimeout(2800);

  const reopened = await scrollView(page);
  const frames = await page.evaluate(() => (window as unknown as { __readerFrames: Array<{ at: number; top: number; max: number }> }).__readerFrames);
  await testInfo.attach('scroll-restore-frames.json', {
    body: JSON.stringify({ saved, reopened, frames }, null, 2),
    contentType: 'application/json',
  });

  const positive = frames.filter((frame) => frame.top > 0);
  expect(positive.length, '重开后必须出现一次真实的正向 scrollTop（否则恢复根本没发生）').toBeGreaterThan(0);
  // 一次性恢复的夹紧特征：首个正帧之后 `scrollTop` 变小。本轮观测为空数组。
  const clamped = frames.filter((frame, index) => index > 0 && frame.top < (frames[index - 1]?.top ?? 0) - 1);
  expect(clamped, `恢复后被夹紧：${JSON.stringify(clamped.slice(0, 4))}`).toEqual([]);

  expect(reopened.top, '重开后 scrollTop 必须等于保存值（±2px）').toBeGreaterThanOrEqual(saved.top - 2);
  expect(reopened.top).toBeLessThanOrEqual(saved.top + 2);
  expect(reopened.max, '重开后的可滚动范围必须与保存时一致，否则锚点不可比').toBe(saved.max);
  expect(reopened.marker, '重开后视口顶必须还是退出前那一行').toBe(saved.marker);
  expect(Math.abs((reopened.dy ?? 0) - (saved.dy ?? 0)), '行在视口里的纵向偏移也要一致').toBeLessThanOrEqual(2);

  // 控制组：同一套恢复逻辑下，另一本书必须从章首打开 —— 排除「全局残留位置」。
  await backToShelf(page);
  await showCards(page);
  await cards.filter({ hasText: CONTROL_TITLE }).click();
  await expect(page.locator('.rd-scroll')).toBeVisible({ timeout: 20_000 });
  await page.waitForTimeout(800);
  const control = await scrollView(page);
  expect(control.top).toBe(0);

  // 预览宿主的存储语义（记录，不断言为产品缺陷）：web-mock 的 SQLite / FS 都是内存实现，
  // 整页 reload 之后书库本身就不存在了，所以这条用例只覆盖「同一文档内的真实路由重开」。
  await page.evaluate(() => sessionStorage.clear());
  await page.reload();
  await page.waitForTimeout(2500);
  const afterReload = await page.evaluate(() => ({
    hasOnboarding: document.querySelector('[data-testid="onboarding_screen"]') !== null,
    hasShelf: document.querySelector('.main-shell') !== null,
    localKeys: Object.keys(localStorage).length,
  }));
  await testInfo.attach('preview-storage-after-reload.json', {
    body: JSON.stringify(afterReload, null, 2),
    contentType: 'application/json',
  });
  expect(afterReload.hasShelf, 'Web 预览重载后不应还留着内存书库（否则说明有人偷偷做了持久化）').toBe(false);
  expect(errors).toEqual([]);
});

/**
 * 第二条验收（新增，不改动上面那条已定稿的用例）：
 * **深滚之后、1.5s 滚动防抖到点之前就走顶栏「返回」**，赶在 1.5s 滚动防抖与 400ms
 * `ProgressSaveCoordinator` 落库之前退出，重开时必须还是同一行。
 *
 * 对应 Android `ReaderScreen.kt:940` 的 `onDispose { saveLatestProgress() }`：
 * 退出的那一刻必须把「当时可见的位置」补写一次，不能指望防抖定时器还活着。
 * Web 侧的同构实现在 `ReaderPage.tsx` 的 `disposeProgress` ref +
 * 卸载 cleanup（`ReaderScreen.kt:851-869`）。
 *
 * 与上面那条用例的分工：
 *   · 上一条等满 2400ms（防抖 + 协调器都落完），验证的是**稳态**落库；
 *   · 这一条把「深滚 → 退出」压进远短于 `SCROLL_SAVE_DEBOUNCE_MS`（1500ms）的
 *     窗口里，验证的是**退出兜底**这一条路径 —— 它不依赖任何 mock：防抖窗口原样
 *     保留（这里恰恰是利用它没到点，断言 `scrollToUnmountMs < 750`），也没有任何
 *     「直接写书库」的旁路，读数一律由 `importLocalBook → loadLibrary()`
 *     重新从 DB 读一遍书架得到。
 *
 * 关于标题里不再出现的「120ms」：早期确实以 ~120ms 为目标窗口跑过（实测 15~86ms
 * 均通过），但 Playwright/WebKit 的往返抖动本身就能到 150ms+，所以**写死 120ms 做
 * 断言只会测出框架噪声**（用例名因此改为「防抖到点前退出」）。用例里落的硬门槛是
 * 「明显早于防抖」；每次实测窗口原样打进 `[scroll-exit-race]` 证据行里，可逐次核对。
 *
 * ⚠️ 仍然**不是冷启动**：web-mock 的 SQLite/FS 是内存实现，整页 reload 会连书库
 * 一起丢掉（上一条用例结尾已经把它钉成断言）。这里的「重开」是同一运行时内的
 * 真实路由重开 + 真实 DB 重读，不能冒充真机冷启动。
 */
test('deep scroll then returning before the progress debounce reopens at the same line', async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));

  await enterApp(page);
  await importTxt(page, RACE_TITLE, BOOK);
  await page.getByRole('button', { name: '继续阅读', exact: true }).click();
  const stage = page.locator('.rd-stage');
  await expect(stage).toContainText('第1段正文1-001节', { timeout: 20_000 });

  // 横排 + 上下滚动（真实排版面板，与上面那条同一套操作）。
  const more = page.getByRole('button', { name: '更多', exact: true });
  if (!(await more.isVisible())) await stage.tap();
  await more.click();
  await page.getByRole('menuitem', { name: '排版设置' }).click();
  const typography = page.getByRole('heading', { name: '阅读排版', exact: true });
  await expect(typography).toBeVisible();
  await page.getByRole('button', { name: '横排', exact: true }).click();
  await page.getByRole('button', { name: '上下滚动', exact: true }).click();
  await page.locator('.rd-sheet-backdrop').filter({ has: typography }).click({ position: { x: 4, y: 4 } });
  const scroller = page.locator('.rd-scroll');
  await expect(scroller).toBeVisible({ timeout: 15_000 });

  /*
   * 「返回」必须已经在位（顶栏出场），否则步骤 0 的 `button[aria-label="返回"]`
   * 选不到东西。工具条一出场就会盖一层 `.rd-scrim`；这里不点它（那会把工具条收掉）。
   */
  if (!(await page.getByRole('button', { name: '返回', exact: true }).isVisible())) await stage.tap();
  await expect(page.getByRole('button', { name: '返回', exact: true })).toBeVisible({ timeout: 10_000 });

  const maxScroll = await scroller.evaluate((el) => Math.round(el.scrollHeight - el.clientHeight));
  expect(maxScroll, '合成长章必须真的可以滚动').toBeGreaterThan(1200);
  // 先滚到 55% 让高度/懒排版彻底稳定，最后一步再冲到 62% —— 那一步才是被计时的「深滚」。
  const midTarget = Math.round(maxScroll * 0.55);
  const target = Math.round(maxScroll * 0.62);
  // 两个落点必须差得开，否则「重开后落在 target」证明不了它跟的是**最后**那次滚动。
  expect(Math.abs(target - midTarget), '55% 与 62% 必须可区分').toBeGreaterThan(100);
  await scroller.evaluate((el, top) => { el.scrollTop = top; }, midTarget);
  await page.waitForTimeout(260);
  const beforeExitMax = await scroller.evaluate((el) => Math.round(el.scrollHeight - el.clientHeight));
  expect(beforeExitMax, '滚到 55% 之后可滚动范围就不该再变了').toBe(maxScroll);

  /*
   * 装计时器 + 退出瞬间快照。
   *
   * 「退出那一刻可见的位置」必须在 React 的 click handler 之前取到 ——
   * 那个 handler 就是 `onBack` → `exitReader()`，它一执行 `.rd-scroll` 就被卸载了。
   * 所以监听器挂在 **capture** 阶段：它先于 React 的冒泡回调运行，能在同一帧里
   * 把 `scrollTop` / 可滚动范围 / 视口顶那一行的行标记一起记下来。
   */
  await page.evaluate((pattern) => {
    interface Snapshot {
      top: number;
      max: number;
      marker: string | null;
      dy: number | null;
    }
    const marks = {
      lastScrollAt: 0,
      committedAt: 0,
      backClickAt: 0,
      unmountedAt: 0,
      scrollEvents: 0,
      atExit: null as Snapshot | null,
    };
    (window as unknown as { __exitRace: typeof marks }).__exitRace = marks;
    const snapshot = (el: HTMLElement): Snapshot => {
      const host = el.getBoundingClientRect();
      const metrics = { top: Math.round(el.scrollTop), max: Math.round(el.scrollHeight - el.clientHeight) };
      const matcher = new RegExp(pattern, 'g');
      const range = document.createRange();
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
        const text = (node as Text).data;
        for (let match = matcher.exec(text); match !== null; match = matcher.exec(text)) {
          range.setStart(node, match.index);
          range.setEnd(node, match.index + match[0].length);
          const rect = range.getClientRects()[0];
          if (rect === undefined || rect.bottom <= host.top + 1) continue;
          return { ...metrics, marker: match[0], dy: Math.round(rect.top - host.top) };
        }
      }
      return { ...metrics, marker: null, dy: null };
    };
    /*
     * `scroll` 是**不冒泡**的元素事件，WebKit 也不把它派发到 document 的捕获阶段，
     * 所以监听器必须挂在 `.rd-scroll` 本体上。这个元素在整段阅读会话里不重建
     * （只有切章才会换 key），一次挂上就够。
     */
    const scrollerEl = document.querySelector('.rd-scroll');
    if (scrollerEl !== null) {
      scrollerEl.addEventListener(
        'scroll',
        () => {
          marks.lastScrollAt = performance.now();
          marks.scrollEvents += 1;
        },
        { passive: true },
      );
    }
    document.addEventListener(
      'click',
      (event) => {
        const target = event.target;
        if (!(target instanceof Element)) return;
        if (target.closest('button[aria-label="返回"]') === null) return;
        marks.backClickAt = performance.now();
        // 同步读数：此刻正文与位置都还在，`goBack()` 尚未执行。
        const el = document.querySelector<HTMLElement>('.rd-scroll');
        marks.atExit = el === null ? null : snapshot(el);
      },
      { capture: true, passive: true },
    );
  }, MARKER.source);

  /*
   * 最后一次深滚 + 退出，**全部在页面内一次跑完**。
   *
   * 为什么必须挤进一个 `evaluate`：CDP/WebKit 的每次往返本身就有几十毫秒
   * （实测 22ms ~ 196ms 抖动），分两次 `evaluate` 测出来的「窗口」大半是测试框架
   * 的调度延迟，不是产品行为。这里的计时从「深滚落成一帧」到「点中返回」全在页内，
   * 只剩产品自己要走的那点工作量。
   *
   * 两个仍是真实路径的点：
   *   · 深滚落成一帧才计时 —— `scrollTop = x` 后立刻导航，WebKit 会把那次 `scroll`
   *     事件连同未提交的滚动一起丢掉（首次试跑 `scrollEvents` 恒为 0），
   *     那就不是「用户可见的深滚」了。等两帧让新的一行真的上屏。
   *   · 点的是顶栏那颗**真按钮**（`button[aria-label="返回"]`），`click()` 派发的
   *     是真 `MouseEvent`，走的是产品自己的 `onBack` → `exitReader()` → `goBack()`，
   *     没有任何替身，也没有直接写书库。
   *
   * 等价性备注：同一套用例用 `page.mouse.click()`（真实指针传输）跑过多轮，窗口为
   * 22ms / 86ms / 15ms / 36ms，结论一致 —— 差别只在测试框架的往返开销。这里为了
   * 让退出窗口只反映产品工作量，才把点击也收进页内。
   */
  const race = await page.evaluate(async (top) => {
    const marks = (window as unknown as {
      __exitRace: {
        lastScrollAt: number; committedAt: number; backClickAt: number; unmountedAt: number;
        scrollEvents: number; atExit: unknown;
      };
    }).__exitRace;
    const el = document.querySelector<HTMLElement>('.rd-scroll');
    const back = document.querySelector<HTMLButtonElement>('button[aria-label="返回"]');
    if (el === null || back === null) throw new Error('缺少 .rd-scroll 或顶栏「返回」按钮');
    el.scrollTop = top;
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    marks.committedAt = performance.now();
    back.click();
    // 等阅读页真的从 DOM 上消失：这才是「退出完成」，也是防抖定时器被卸载清掉的那一刻。
    await new Promise<void>((resolve) => {
      const check = (): void => {
        if (document.querySelector('.rd-scroll') === null) resolve();
        else requestAnimationFrame(check);
      };
      requestAnimationFrame(check);
    });
    marks.unmountedAt = performance.now();
    return {
      ...marks,
      // 深滚落成一帧 → 点中「返回」：这就是「用户看到新位置之后多久退出」。
      fromCommitMs: Math.round(marks.backClickAt - marks.committedAt),
      // scroll 事件（产品真正观测到位置）→ 点中「返回」。
      fromScrollEventMs: marks.lastScrollAt > 0 ? Math.round(marks.backClickAt - marks.lastScrollAt) : null,
      // scroll 事件 → 阅读页卸载：退出动作的全部耗时。
      scrollToUnmountMs: marks.lastScrollAt > 0 ? Math.round(marks.unmountedAt - marks.lastScrollAt) : null,
    };
  }, target);
  expect(race.committedAt, '深滚必须在 `.rd-scroll` 上落地').toBeGreaterThan(0);
  await expect(page.locator('.main-shell')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('.rd-scroll')).toHaveCount(0);

  expect(race.scrollEvents, '深滚必须真的产生过 scroll 事件（否则退出兜底无从谈起）').toBeGreaterThan(0);
  expect(race.backClickAt, '没能观察到点中「返回」的时刻').toBeGreaterThan(0);
  expect(race.fromScrollEventMs, '深滚必须真的产生过 scroll 事件').not.toBeNull();
  /*
   * 竞态条件本身：从「深滚的 scroll 事件」到「阅读页卸载」必须**明显短于**
   * `SCROLL_SAVE_DEBOUNCE_MS`（1500ms），这样 1.5s 防抖那次保存根本没机会跑，
   * `saveReaderProgress(…, { commit })` 的落库只能由退出兜底产生。
   *
   * 这里刻意不写死 120ms：那只是早期试跑压过的窗口，而框架往返抖动本身就有几十毫秒
   * （实测 15~196ms），把 120 写成产品约束会让用例时红时绿。用 1500ms 的一半做
   * 硬门槛 —— 只要落在里面，就证明「防抖没到点就已退出」，这才是要钉的行为；
   * 实测值另外记录在 `race` 里，供人核对这次的窗口有多窄。
   */
  expect(
    race.scrollToUnmountMs,
    'scroll 事件 → 阅读页卸载必须拿到',
  ).not.toBeNull();
  expect(
    race.scrollToUnmountMs as number,
    `必须在防抖保存（1500ms）之前就退出（实际 ${String(race.scrollToUnmountMs)}ms）`,
  ).toBeLessThan(750);
  const atExit = race.atExit as { top: number; max: number; marker: string | null; dy: number | null } | null;
  expect(atExit, '退出那一刻必须能读到 `.rd-scroll` 的可见位置').not.toBeNull();
  const saved = atExit as { top: number; max: number; marker: string | null; dy: number | null };
  // 退出瞬间确实在深处：证明这一跑真的触发了「防抖还没到点」的竞态。
  expect(saved.top, '退出瞬间必须已经在深处（否则这条用例没有覆盖竞态）').toBeGreaterThan(target - 40);
  expect(saved.marker, '退出瞬间视口顶必须落在某一条行标记上').not.toBeNull();
  expect(saved.max).toBe(maxScroll);

  // 强制从 DB 重读书架：导入对照书时 `importLocalBook` 结束会 `loadLibrary()`。
  await importTxt(page, RACE_CONTROL_TITLE, '第一章 竞态\n只有一行正文。');
  await page.waitForTimeout(1200);
  await showCards(page);
  const cards = page.locator('.hp-book-card');
  await expect(cards).toHaveCount(2);

  /*
   * 书架卡片上顺手读一次「卡片自己显示的进度」当旁证。
   * ⚠️ 只能**有界**读取：`bookCardShowsProgress`（homeViewModel.ts:611）要求
   * `currentChapterIndex > 0`，而这条用例始终停在第 1 章，所以标签根本不会渲染。
   * 用不带超时的 `textContent()` 会一直等到用例超时（实测 180s），那是测试自己的 bug。
   */
  const progressLabel = cards.filter({ hasText: RACE_TITLE }).locator('.hp-book-card__progress-label');
  const cardProgress = (await progressLabel.count()) > 0 ? await progressLabel.textContent() : null;

  await page.evaluate(() => {
    const frames: Array<{ at: number; top: number; max: number }> = [];
    (window as unknown as { __readerFrames: typeof frames }).__readerFrames = frames;
    const started = performance.now();
    const tick = (): void => {
      const element = document.querySelector<HTMLElement>('.rd-scroll');
      if (element !== null) {
        frames.push({
          at: Math.round(performance.now() - started),
          top: Math.round(element.scrollTop),
          max: Math.round(element.scrollHeight - element.clientHeight),
        });
      }
      if (performance.now() - started < 3000) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await cards.filter({ hasText: RACE_TITLE }).click();
  await expect(page.locator('.rd-scroll')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('.rd-chapter-heading')).toHaveText(HEADINGS[0] ?? '', { timeout: 20_000 });
  await page.waitForTimeout(2800);

  const reopened = await scrollView(page);
  const frames = await page.evaluate(() => (window as unknown as { __readerFrames: Array<{ at: number; top: number; max: number }> }).__readerFrames);
  const evidence = { target, maxScroll, race, saved, cardProgress, reopened, firstFrames: frames.slice(0, 12) };
  // 失败时 Playwright 不落 attach，所以同一份证据也打进 stdout，跑一次就能读全。
  console.log(`[scroll-exit-race] ${JSON.stringify(evidence)}`);
  await testInfo.attach('scroll-exit-race.json', {
    body: JSON.stringify(evidence, null, 2),
    contentType: 'application/json',
  });

  const positive = frames.filter((frame) => frame.top > 0);
  expect(positive.length, '重开后必须出现一次真实的恢复滚动').toBeGreaterThan(0);
  const clamped = frames.filter((frame, index) => index > 0 && frame.top < (frames[index - 1]?.top ?? 0) - 1);
  expect(clamped, `恢复后被夹紧：${JSON.stringify(clamped.slice(0, 4))}`).toEqual([]);

  // 核心断言：防抖到点前退出，位置也必须落在**退出那一刻可见的位置**（±2px），而不是 0。
  expect(reopened.top, '防抖到点前退出也必须保存住深滚位置（0 = 退出兜底没写）').toBeGreaterThan(target - 40);
  expect(reopened.top, '重开后 scrollTop 必须等于退出那一刻的值').toBeGreaterThanOrEqual(saved.top - 2);
  expect(reopened.top, '重开后 scrollTop 必须等于退出那一刻的值').toBeLessThanOrEqual(saved.top + 2);
  /*
   * 非空洞性：`midTarget`（55%）是**更早**的一次滚动，且最终没有被单独落库 ——
   * 若重开后落在 midTarget 附近而不是 target，说明写下去的是过期位置。
   * 没有这条，「落在 ±2px」也可能恰好被上一次的位置满足。
   */
  expect(
    Math.abs(reopened.top - midTarget),
    '重开位置不能是更早的那次滚动（55%）—— 那说明写库的是过期位置',
  ).toBeGreaterThan(Math.abs(target - midTarget) / 2);;
  expect(reopened.max, '重开后的可滚动范围必须与保存时一致，否则锚点不可比').toBe(saved.max);
  expect(reopened.marker, '重开后视口顶必须还是退出前那一行').toBe(saved.marker);
  expect(Math.abs((reopened.dy ?? 0) - (saved.dy ?? 0)), '行在视口里的纵向偏移也要一致').toBeLessThanOrEqual(2);

  // 控制组：同一套恢复逻辑下，另一本书仍从章首打开。
  await backToShelf(page);
  await showCards(page);
  await cards.filter({ hasText: RACE_CONTROL_TITLE }).click();
  await expect(page.locator('.rd-scroll')).toBeVisible({ timeout: 20_000 });
  await page.waitForTimeout(800);
  const control = await scrollView(page);
  expect(control.top).toBe(0);

  expect(errors).toEqual([]);
});

