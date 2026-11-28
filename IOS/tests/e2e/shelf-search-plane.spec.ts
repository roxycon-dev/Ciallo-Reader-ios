/**
 * 书架搜索面板（E107）—— **已挂载的整合验收**，不是组件单测。
 *
 * 被测对象
 * ────────
 *  `HomePage` 挂载的真实 `ShelfSearchPlane`（`src/ui/components/shelf/ShelfSearch.tsx:161`）
 *  + `ShelfSearchResults`（L217）→ 纯逻辑 `src/core/wenku/shelfSearch.ts`。
 *  对应 Android `ui/shelf/ShelfSearch.kt:126-356` 与调用点 `HomeScreen.kt:867-875`：
 *  ```kotlin
 *  ShelfSearchPlane(
 *      state = search,
 *      books = books,                         // 全部本地书，不是 sortedBooks
 *      favorites = favoriteItems,
 *      inaccessibleCategories = inaccessibleCategories,
 *      favoritesLocked = favoritesLocked,
 *      onBookClick = { book -> dismissSearchKeyboard(); onBookClick(book) },
 *      onFavoriteClick = { item -> dismissSearchKeyboard(); onOpenFavorite(item) },
 *  )
 *  ```
 *  所以本文件断言的是**跨分类**（当前选中的分类不参与过滤）、双分组、三字段、
 *  隐私两项（受保护分类 / 锁定的「我喜欢的」），以及结果行自身的 2D 封面起飞。
 *
 * 为什么用真实导入 + 真实离线漫画源
 * ──────────────────────────────────
 *  · 本地书：`parity/fixtures/volume-flight-parity.epub`（标题「整卷飞行验收」、
 *    作者「Ciallo 对拍工坊」）与 `readingRoundTrip.txt`（导入名即标题，作者落
 *    「未知作者」）——两类作者字符串让 `作者` 字段的命中/不命中都能被区分。
 *  · 「我喜欢的」：`parity/fixtures/comicSourceOffline.js`，离线执行、无实网，
 *    收藏标题 = 搜索关键词，因此「我喜欢的」分组里的行是可预期的。
 *  · 网络：`guardNetwork` 拦掉所有非本机请求。
 *
 * 结果行起飞（不是重新实现过滤，也不是弱化原有用例）
 * ──────────────────────────────────────────────────
 *  `ShelfSearch.kt:312-320`：
 *  ```kotlin
 *  val fly = flightKey != null && !LocalReduceMotion.current
 *  val source = remember(flightKey, coverModel) { SearchCoverSource() }
 *  GlassCard(…, onClick = {
 *      if (flightKey != null && fly) source.bounds?.let {
 *          WenkuFlightBridge.begin(flightKey, it, source.image, radius = 6.dp)
 *      }
 *      onClick()
 *  })
 *  ```
 *  `source.bounds = it.boundsInRoot()` 取的是**结果行 42×56 的封面框**（L327-334），
 *  不是书架网格卡的封面。因此这里按「起飞点 = `.shelf-search__cover` 的矩形」验收 ——
 *  这正是 Android 的运动，不属于可以放宽的实现细节。
 */
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

const EPUB = readFileSync(new URL('../../parity/fixtures/volume-flight-parity.epub', import.meta.url));
const TXT = readFileSync(new URL('../../parity/fixtures/readingRoundTrip.txt', import.meta.url));
const OFFLINE_SOURCE = readFileSync(new URL('../../parity/fixtures/comicSourceOffline.js', import.meta.url));

const EPUB_TITLE = '整卷飞行验收';
const EPUB_AUTHOR = 'Ciallo 对拍工坊';
const CHAPTER_ONE = '书架把这本书端起来的那一刻，封面先离开，整卷随后跟上。';
const TRAVEL_CATEGORY = '旅行验收';
const FAVORITE_QUERY = '收藏搜索验收';

interface CoverFrame {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly opacity: number;
  readonly texture: string;
}
interface CoverLeg {
  readonly direction: string;
  readonly frames: CoverFrame[];
}
declare global {
  interface Window {
    __shelfSearchCoverLegs?: CoverLeg[];
    __shelfSearchCoverLoop?: boolean;
  }
}

/** 封面飞行记录器（DOM 契约同 `flat-shelf-cover-flight.spec.ts`：`.wenku-cover-flight`）。 */
async function installCoverFlightObserver(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const legs: CoverLeg[] = [];
    window.__shelfSearchCoverLegs = legs;
    const sample = (node: Element): void => {
      const cover = node.querySelector('.wenku-cover-flight__cover');
      if (!(cover instanceof HTMLElement)) return;
      const direction = node.getAttribute('data-wenku-cover-flight') ?? '';
      let leg = legs.at(-1);
      if (leg === undefined || leg.direction !== direction) {
        leg = { direction, frames: [] };
        legs.push(leg);
      }
      const rect = cover.getBoundingClientRect();
      const opacity = Number(cover.style.opacity === '' ? '1' : cover.style.opacity);
      const texture = (cover.style.backgroundImage ?? '').slice(0, 32);
      const last = leg.frames.at(-1);
      if (
        last !== undefined &&
        Math.abs(last.left - rect.left) < 0.5 &&
        Math.abs(last.top - rect.top) < 0.5 &&
        Math.abs(last.right - rect.right) < 0.5 &&
        Math.abs(last.bottom - rect.bottom) < 0.5 &&
        Math.abs(last.opacity - opacity) < 0.01
      ) {
        return;
      }
      leg.frames.push({
        left: rect.left,
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
        opacity,
        texture,
      });
    };
    const loop = (): void => {
      const node = document.querySelector('.wenku-cover-flight');
      if (node === null) {
        window.__shelfSearchCoverLoop = false;
        return;
      }
      sample(node);
      requestAnimationFrame(loop);
    };
    const kick = (): void => {
      if (window.__shelfSearchCoverLoop === true) return;
      if (document.querySelector('.wenku-cover-flight') === null) return;
      window.__shelfSearchCoverLoop = true;
      requestAnimationFrame(loop);
    };
    new MutationObserver((records) => {
      for (const record of records) {
        if (record.type === 'attributes' && record.target instanceof Element) {
          if (record.target.matches('.wenku-cover-flight')) sample(record.target);
          else {
            const owner = record.target.closest?.('.wenku-cover-flight');
            if (owner !== null && owner !== undefined) sample(owner);
          }
        }
        for (const node of record.addedNodes) {
          if (!(node instanceof Element)) continue;
          if (node.matches('.wenku-cover-flight')) sample(node);
          for (const nested of node.querySelectorAll('.wenku-cover-flight')) sample(nested);
        }
      }
      kick();
    }).observe(document, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['data-wenku-cover-flight', 'style'],
    });
  });
}

async function coverLegs(page: Page): Promise<CoverLeg[]> {
  return page.evaluate(() => window.__shelfSearchCoverLegs ?? []);
}

/** 夹具验收不允许任何实网依赖。 */
async function guardNetwork(page: Page): Promise<string[]> {
  const offenders: string[] = [];
  await page.route('**/*', (route) => {
    const url = route.request().url();
    if (url.startsWith('data:') || url.startsWith('blob:')) return route.continue();
    if (/^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(url)) return route.continue();
    offenders.push(url);
    return route.abort();
  });
  return offenders;
}

async function enterApp(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.getByTestId('onboarding_screen')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('onboarding_skip_button').click();
  await expect(page.locator('.main-shell')).toBeVisible({ timeout: 15_000 });
}

type Picked = { name: string; mimeType: string; buffer: Buffer };

async function pickFiles(page: Page, trigger: ReturnType<Page['getByTestId']> | ReturnType<Page['getByRole']>, files: Picked[]): Promise<void> {
  const chooser = page.waitForEvent('filechooser');
  await trigger.click();
  await (await chooser).setFiles(files);
}

/**
 * Android 1.6.9 默认 `shelfUses3dView = true`；平面卡片由「切换列表」翻出来
 * （同 `flat-shelf-cover-flight.spec.ts:198`）。
 */
async function useFlatShelf(page: Page): Promise<void> {
  await expect(page.locator('.home-3d-shelf')).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: '切换列表', exact: true }).click();
  await expect(page.locator('.hp-grid')).toBeVisible({ timeout: 10_000 });
}

/** 搜索入口：Android `WenkuExpandableSearch` 的 `contentDescription = tr("搜索书架")`。 */
async function openShelfSearch(page: Page): Promise<void> {
  await page.getByRole('button', { name: /^搜索(书架)?$/ }).click();
  await expect(page.getByTestId('shelf_search_plane')).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId('shelf_search_results')).toBeVisible({ timeout: 10_000 });
}

/**
 * 页头搜索框：挂载保留了既有 `.hp-search__input` DOM（`HomePage.tsx` 的注释写明：
 * 同一条输入框、同一个「搜索」/「Clear」语义），只把数据源换成 `useShelfSearchState()`。
 * `aria-label` 随字段三支变化（`HomeScreen.kt:853-857`），所以这里按类名取元素、
 * 另行断言 aria-label。
 */
function searchInput(page: Page) {
  return page.locator('.hp-search__input');
}

function resultRows(page: Page) {
  return page.locator('.shelf-search__row');
}

async function typeQuery(page: Page, query: string): Promise<void> {
  await searchInput(page).fill(query);
}

/** 阅读器的返回键在沉浸态下不渲染；先点一下正文让顶栏浮出来（同 `volume-flight.spec.ts:320`）。 */
async function leaveReader(page: Page): Promise<void> {
  await page.locator('.rd-stage').tap();
  await page.getByRole('button', { name: '返回', exact: true }).click();
  await expect(page.locator('.main-shell')).toBeVisible({ timeout: 20_000 });
}

/** 通过**真实离线漫画源**得到一条「我喜欢的」（无实网，与 `reading-flow.spec.ts` 同源同夹具）。 */
async function addOfflineFavorite(page: Page, keyword: string): Promise<void> {
  await page.getByRole('button', { name: '书库', exact: true }).click();
  await page.getByTestId('welcome_source_manage_card').click();
  await page.getByRole('button', { name: '导入 JSON 书源', exact: true }).click();
  await pickFiles(page, page.getByRole('button', { name: '导入漫画源 JS 文件', exact: true }), [
    { name: 'parity-source.js', mimeType: 'text/javascript', buffer: OFFLINE_SOURCE },
  ]);
  const preview = page.getByTestId('comic-source-import-sheet');
  await preview.getByRole('button', { name: '导入所选（1）', exact: true }).click();
  await expect(preview).toBeHidden();
  await page.getByRole('button', { name: '返回', exact: true }).click();

  await page.locator('.lib-search__source').click();
  await page.getByRole('button', { name: /对拍漫画书源/ }).click();
  const query = page.getByRole('textbox', { name: '搜索书名或作者', exact: true });
  await query.fill(keyword);
  await query.press('Enter');
  const card = page.getByTestId('library_book_card').filter({ hasText: keyword });
  await expect(card).toBeVisible({ timeout: 30_000 });
  await card.getByRole('button', { name: '加入我喜欢的', exact: true }).click();
  /**
   * 写入成功的确认是 `FavoriteAddController.commitAdded` 的 toast
   * （`FAVORITE_ADDED_MESSAGE = '已收进「我喜欢的」♡'`）。
   * 卡片上的小心心要等页面重新 `favoriteKeys()` 才翻面，不是「收藏成功」的可靠判据；
   * 这里等 toast（= 真的落库），再去书架验证面板里的分组。
   */
  await expect(page.getByText('已收进「我喜欢的」♡')).toBeVisible({ timeout: 20_000 });
}

test('书架搜索面板：跨分类搜索、三字段、双分组、隐私屏蔽与结果行封面起飞', async ({ page }) => {
  test.setTimeout(240_000);
  const offenders = await guardNetwork(page);
  await installCoverFlightObserver(page);
  await enterApp(page);

  /* ── ① 两种分类的真实本地书：默认分类 1 本 EPUB，旅行验收分类 2 本 TXT ── */
  await pickFiles(page, page.getByTestId('empty_bookshelf_import_button'), [
    { name: `${EPUB_TITLE}.epub`, mimeType: 'application/epub+zip', buffer: EPUB },
  ]);
  await expect(page.getByText(EPUB_TITLE, { exact: true }).first()).toBeVisible({ timeout: 30_000 });

  const shelf = page.locator('.home-shelf');
  // 先切平面书架：**空分类下没有 3D 书架**（`shelfUses3d` 要求 sortedBooks 非空），
  // 所以必须趁默认分类还有 1 本书时翻列表，再进空分类导入。
  await useFlatShelf(page);

  await shelf.getByRole('button', { name: '新建分类', exact: true }).click();
  const categoryDialog = page.getByRole('dialog', { name: '新建书架分类', exact: true });
  await categoryDialog.getByRole('textbox', { name: '名称' }).fill(TRAVEL_CATEGORY);
  await categoryDialog.getByRole('button', { name: '新建', exact: true }).click();
  const travelPill = shelf.getByRole('button', { name: `分类 ${TRAVEL_CATEGORY}` });
  await travelPill.click();
  await expect(travelPill).toHaveAttribute('aria-pressed', 'true');

  // 空分类落的是「分类下没有图书」空态，导入入口在空态卡片里。
  await pickFiles(page, page.getByRole('button', { name: '在此分类下导入新书', exact: true }), [
    { name: '旅行甲.txt', mimeType: 'text/plain', buffer: TXT },
    { name: '旅行乙.txt', mimeType: 'text/plain', buffer: TXT },
  ]);
  // 多选导入必定弹「导入结果」对话框（它盖住整页，不关掉后面点什么都点不到）。
  const importReport = page.getByRole('dialog', { name: '导入结果', exact: true });
  await expect(importReport).toContainText('成功 2 本，失败 0 本', { timeout: 30_000 });
  await importReport.getByRole('button', { name: '完成', exact: true }).click();
  await expect(importReport).toBeHidden();
  await expect(page.locator('.hp-book-card')).toHaveCount(2, { timeout: 30_000 });

  /* ── ② 回到默认分类：网格里只剩 EPUB，搜索仍能跨分类搜出旅行的两本 ── */
  await shelf.getByRole('button', { name: '分类 默认' }).click();
  await expect(page.locator('.hp-book-card')).toHaveCount(1);
  await openShelfSearch(page);

  await typeQuery(page, '旅行');
  // 250ms 去抖（L220-223）：跨分类结果从**全部 books** 里出，与当前选中分类无关。
  await expect(resultRows(page)).toHaveCount(2, { timeout: 15_000 });
  await expect(page.locator('.shelf-search__section-title')).toHaveText(['我的书架']);
  await expect(page.locator('.shelf-search__section-count')).toHaveText(['2 项']);
  await expect(page.getByTestId('shelf_search_results')).toContainText('旅行甲');
  await expect(page.getByTestId('shelf_search_results')).toContainText('旅行乙');
  // 默认分类的那本不该被关键词带出来（否则「2 本」可能只是没过滤）。
  await expect(page.getByTestId('shelf_search_results')).not.toContainText(EPUB_TITLE);

  /* ── ③ 三个字段：`全部 / 书名 / 作者`，`matches()` 大小写不敏感且按字段收窄 ── */
  await expect(page.locator('.shelf-search__fields [role="radio"]')).toHaveCount(3);
  await page.getByRole('radio', { name: '全部' }).click();
  await expect(page.getByRole('radio', { name: '全部' })).toHaveAttribute('aria-checked', 'true');

  // 本地 TXT 的作者是「未知作者」，所以 `作者` 字段搜「旅行」必须 0 命中；
  // 而 `书名` 字段有命中 —— 这条对照同时证明字段真的参与了过滤（不是两处都查）。
  await page.getByRole('radio', { name: '作者' }).click();
  await expect(searchInput(page)).toHaveAttribute('aria-label', '输入作者');
  await typeQuery(page, '旅行');
  await expect(resultRows(page)).toHaveCount(0, { timeout: 15_000 });
  await expect(page.locator('.shelf-search__empty')).toHaveText('没有找到匹配的书籍');

  // EPUB 的作者「Ciallo 对拍工坊」只在作者字段命中（大小写不敏感 → 小写片段也命中）。
  await typeQuery(page, EPUB_AUTHOR.slice(-4));
  await expect(resultRows(page)).toHaveCount(1, { timeout: 15_000 });
  await expect(resultRows(page).first()).toContainText(EPUB_TITLE);
  await expect(page.locator('.shelf-search__section-count')).toHaveText(['1 项']);

  await page.getByRole('radio', { name: '书名' }).click();
  await expect(searchInput(page)).toHaveAttribute('aria-label', '输入书名');
  await expect(resultRows(page)).toHaveCount(0, { timeout: 15_000 });
  await expect(page.locator('.shelf-search__empty')).toHaveText('没有找到匹配的书籍');

  await page.getByRole('radio', { name: '全部' }).click();
  await expect(searchInput(page)).toHaveAttribute('aria-label', '输入书名或作者');
  await expect(resultRows(page)).toHaveCount(1, { timeout: 15_000});

  /* ── ④ 结果行自己的 2D 封面起飞：起点是 42×56 的结果行封面，不是网格卡 ── */
  const rowCover = resultRows(page).first().locator('.shelf-search__cover');
  const rowCoverBox = await rowCover.boundingBox();
  expect(rowCoverBox, 'the search row must expose its 42×56 cover box').not.toBeNull();
  // L327-332 `Box(Modifier.size(width = 42.dp, height = 56.dp))`（CSS: 42 / 56）。
  expect(Math.round(rowCoverBox?.width ?? 0)).toBe(42);
  expect(Math.round(rowCoverBox?.height ?? 0)).toBe(56);

  await resultRows(page).first().getByRole('button').click();

  await expect
    .poll(async () => (await coverLegs(page)).filter((leg) => leg.direction === 'departing').length, {
      timeout: 20_000,
      message: 'the search result row must depart through WenkuFlightBridge (ShelfSearch.kt:312-320)',
    })
    .toBe(1);
  await expect
    .poll(async () => (await coverLegs(page)).at(-1)?.frames.at(-1)?.opacity ?? 1, {
      timeout: 20_000,
      message: 'expected the search-row flight to fade out before the frames are read',
    })
    .toBeLessThan(0.35);

  const leg = (await coverLegs(page)).find((entry) => entry.direction === 'departing');
  const frames = leg?.frames ?? [];
  expect(frames.length, 'the flight should be sampled as several distinct frames').toBeGreaterThanOrEqual(3);
  for (const frame of frames) {
    expect(frame.texture, 'every frame must carry the rasterised cover texture').toMatch(/^url\("?data:image\/png/);
  }
  const first = frames[0];
  expect(first).toBeDefined();
  if (first !== undefined && rowCoverBox !== null) {
    // `source.bounds = it.boundsInRoot()` —— 起飞矩形就是结果行封面框（±3px 抗抖动）。
    expect(Math.abs(first.left - rowCoverBox.x)).toBeLessThanOrEqual(3);
    expect(Math.abs(first.top - rowCoverBox.y)).toBeLessThanOrEqual(3);
    expect(Math.abs(first.right - (rowCoverBox.x + rowCoverBox.width))).toBeLessThanOrEqual(3);
    expect(Math.abs(first.bottom - (rowCoverBox.y + rowCoverBox.height))).toBeLessThanOrEqual(3);
    // 行封面 42×56 的宽高比（`fitWenkuCover` 等比，不拉伸）。
    expect(Math.abs((first.right - first.left) / (first.bottom - first.top) - 42 / 56)).toBeLessThan(0.06);
  }
  const widths = frames.map((frame) => frame.right - frame.left);
  // ④ 逐帧长大到视口（`coverFlightLayout.fillScale`），不是原地淡出。
  expect(widths.at(-1) ?? 0).toBeGreaterThan((widths[0] ?? 0) * 1.5);
  const viewport = page.viewportSize();
  expect(Math.max(...widths)).toBeGreaterThanOrEqual((viewport?.width ?? 393) * 0.9);
  expect(frames.at(-1)?.opacity ?? 1).toBeLessThan(0.35);
  // 打开的是真实章节（结果行点击不是「只收面板」）。
  await expect(page.locator('.rd-stage')).toContainText(CHAPTER_ONE, { timeout: 30_000 });

  // 到这一步为止（导入 → 跨分类搜索 → 三字段 → 结果行起飞 → 进 reader）**一次网络都没有**。
  expect(offenders, 'import, shelf browsing and the shelf search panel must stay offline').toEqual([]);

  /* ── ⑤ 回书架：用离线漫画源造一条「我喜欢的」，验证第二个分组 ── */
  await leaveReader(page);
  await addOfflineFavorite(page, FAVORITE_QUERY);
  await page.getByRole('button', { name: '书架', exact: true }).click();
  await expect(page.locator('.home-page')).toBeVisible({ timeout: 20_000 });

  // 平面书架状态被保存过；若又回到 3D 就再切回列表（`useFlatShelf` 已把偏好落库）。
  if ((await page.locator('.hp-grid').count()) === 0) await useFlatShelf(page);

  await openShelfSearch(page);
  await typeQuery(page, FAVORITE_QUERY);
  await expect(page.locator('.shelf-search__section-title')).toHaveText(['我喜欢的'], { timeout: 15_000 });
  await expect(page.locator('.shelf-search__section-count')).toHaveText(['1 项']);
  await expect(resultRows(page)).toHaveCount(1);
  await expect(resultRows(page).first()).toContainText(FAVORITE_QUERY);
  // 收藏行是漫画：`flightKey = book.id.toString().takeUnless { book.isComic }` → 无 flightKey。
  await expect(resultRows(page).first()).toHaveAttribute('data-flight-key', '');

  /* ── ⑥ 隐私：开启隐私模式后「我喜欢的」整组隐藏，受保护分类的书从结果里消失 ── */
  await page.getByRole('button', { name: '设置', exact: true }).click();
  await page.getByRole('switch', { name: '隐私模式', exact: true }).click();
  const pinCard = page.locator('.privacy-windows-pin-card');
  await expect(pinCard).toBeVisible({ timeout: 20_000 });
  const enterPin = async (pin: string): Promise<void> => {
    for (const digit of pin) {
      await pinCard.getByRole('button', { name: digit, exact: true }).click();
      await page.waitForTimeout(80);
    }
  };
  await enterPin('123456');
  await expect(page.locator('.privacy-windows-pin-title')).toHaveText('再次输入以确认');
  await enterPin('123456');
  const manage = page.locator('.privacy-windows-manage-card');
  await expect(manage).toBeVisible({ timeout: 20_000 });
  /**
   * `favoritesLocked = favoritesProtected && privacyModeEnabled && !favoritesUnlocked` ——
   * 三个条件缺一不可，所以「我喜欢的」必须**单独**打开保护开关（管理窗口里的
   * 「「我喜欢的」需要密码」，写 `favorites_protected`）；只开隐私模式不会锁收藏。
   */
  const protectFavorites = manage.getByRole('switch', { name: '「我喜欢的」需要密码', exact: true });
  await protectFavorites.click();
  await expect(protectFavorites).toHaveAttribute('aria-checked', 'true');
  const protectTravel = manage.getByRole('switch', { name: `保护分类 ${TRAVEL_CATEGORY}`, exact: true });
  await protectTravel.click();
  await expect(protectTravel).toHaveAttribute('aria-checked', 'true');
  await manage.getByRole('button', { name: '完成', exact: true }).click();

  await page.getByRole('button', { name: '书架', exact: true }).click();
  await expect(page.locator('.home-page')).toBeVisible({ timeout: 20_000 });
  await openShelfSearch(page);
  /**
   * 从「进书架」这一刻起重新记网络账本：前面书库页的「搜索用词」会去 Wikidata 查词
   * （与书架搜索面板无关，而且已被 `guardNetwork` abort，没有真实流量）。
   * 书架搜索这一段本身**必须一次请求都不发**。
   */
  const searchNetworkBaseline = offenders.length;

  // `favoritesLocked = favoritesProtected && privacyModeEnabled && !favoritesUnlocked`
  // → 收藏分组整组不渲染（L227-230）。
  await typeQuery(page, FAVORITE_QUERY);
  await expect(page.locator('.shelf-search__empty')).toHaveText('没有找到匹配的书籍', { timeout: 15_000 });
  await expect(page.locator('.shelf-search__section-title')).toHaveCount(0);
  await expect(resultRows(page)).toHaveCount(0);
  await expect(page.getByTestId('shelf_search_results')).not.toContainText(FAVORITE_QUERY);

  // `filterShelfBooks` 的 `category !in inaccessibleCategories` → 受保护分类的两本全部隐藏。
  await typeQuery(page, '旅行');
  await expect(page.locator('.shelf-search__empty')).toHaveText('没有找到匹配的书籍', { timeout: 15_000 });
  await expect(resultRows(page)).toHaveCount(0);
  await expect(page.getByTestId('shelf_search_results')).not.toContainText('旅行甲');

  // 未受保护的默认分类照旧可搜（证明上面的「0 命中」不是整个面板坏了）。
  await typeQuery(page, '整卷');
  await expect(resultRows(page)).toHaveCount(1, { timeout: 15_000 });
  await expect(resultRows(page).first()).toContainText(EPUB_TITLE);

  /**
   * 夹具验收不允许实网依赖。整个流程里**唯一**尝试联网的是书库页自己的「搜索用词」
   * 词条联想（`https://www.wikidata.org/…`），与书架搜索面板无关，且已被 `guardNetwork`
   * abort —— 没有任何真实请求发出。除此之外一条都不许有。
   */
  const unexpected = offenders.filter((url) => !url.startsWith('https://www.wikidata.org/'));
  expect(unexpected, 'only the library keyword lookup may attempt the network, and it is aborted').toEqual([]);
  expect(
    offenders.length - searchNetworkBaseline,
    'opening the shelf search panel and typing must not issue any request at all',
  ).toBe(0);
});
