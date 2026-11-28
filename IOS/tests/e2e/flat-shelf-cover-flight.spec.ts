/**
 * 平面（列表）书架 / 书架搜索的**单封封面**起飞验收。
 *
 * 与 `volume-flight.spec.ts` 的分工
 * ────────────────────────────────
 *  `volume-flight.spec.ts` 覆盖的是 **3D 书架**那条路（`ArchiveShelf.openBook` →
 *  `WenkuVolumeFlightBridge`，整卷 SVG 飞行）。本文件只覆盖 Android 1.6.9 的另一条
 *  同源入口：**平面卡片 / 搜索结果行**的点击 —— `HomeScreen.kt:781-795`
 *  ```kotlin
 *  if (!tapped.isComic) {
 *      val cover = shelfSelection.coverRect(key)
 *      if (cover != null) {
 *          WenkuFlightBridge.begin(bookKey = key, bounds = cover,
 *              image = WenkuCoverSnapshots.get(key), radius = shelfCardRadius)
 *      }
 *  }
 *  onBookClick(tapped)
 *  ```
 *  iOS 侧同一分支在 `src/ui/pages/HomePage.tsx:2477-2508`（`onTapItem`），逐行同构：
 *  `coverElements` 提供 `bounds`，`wenkuCoverSnapshots` 提供已光栅化的贴图。
 *
 * 为什么用 MutationObserver + rAF 采样，而不是 `waitForFunction`
 * ────────────────────────────────────────────────────────────
 *  飞行覆盖层在 `COVER_FLIGHT_MS + 240`（`WENKU_FLIGHT_CANCEL_GRACE_MS`）后就被
 *  `cancelCurrent` 摘掉，`finished` 之后 `request` 直接回 null。`waitForFunction`
 *  只能看到「最终态」，一旦首帧落在两次轮询之间就什么都抓不到；而交接点那几帧的
 *  几何只能在**当帧**量。所以：`addInitScript` 装记录器（必须在首个断言前），
 *  MutationObserver 负责「有节点了」，rAF 循环负责逐帧采样。
 */
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

/** 真实 EPUB 夹具（`volume-flight.spec.ts` 同款）：封面 180×240，第一章正文可核对。 */
const EPUB = readFileSync(new URL('../../parity/fixtures/volume-flight-parity.epub', import.meta.url));
const TITLE = '整卷飞行验收';
const COVER_WIDTH = 180;
const COVER_HEIGHT = 240;
/** 第一章首句 —— 只用来确认路由真的进了 reader，不是停在书架上。 */
const CHAPTER_ONE = '书架把这本书端起来的那一刻，封面先离开，整卷随后跟上。';

interface CoverFrame {
  /** 距该腿首帧的毫秒数。 */
  readonly at: number;
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly opacity: number;
  /** `backgroundImage` 的前缀：`url("data:image/png;base64,…")` 或空（纸面兜底）。 */
  readonly texture: string;
}

interface CoverLeg {
  /** `data-wenku-cover-flight`：`departing`（去程）/ `returning`（归程）。 */
  readonly direction: string;
  readonly frames: CoverFrame[];
}

declare global {
  interface Window {
    __coverLegs?: CoverLeg[];
    __coverLoopRunning?: boolean;
  }
}

/**
 * 装封面飞行记录器（`WenkuCoverFlight.tsx` 的 DOM 契约：
 * `.wenku-cover-flight[data-wenku-cover-flight]` > `.wenku-cover-flight__cover`）。
 *
 * 采样只在节点存在期间跑 rAF，节点消失即停 —— 不留下常驻定时器污染后续用例。
 */
async function installCoverFlightObserver(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const legs: CoverLeg[] = [];
    window.__coverLegs = legs;
    /** 当前这条腿的首帧时刻（`at` 的相对零点）。 */
    let firstSeen = performance.now();

    const sample = (node: Element): void => {
      const cover = node.querySelector('.wenku-cover-flight__cover');
      if (!(cover instanceof HTMLElement)) return;
      const direction = node.getAttribute('data-wenku-cover-flight') ?? '';
      let leg = legs.at(-1);
      if (leg === undefined || leg.direction !== direction) {
        leg = { direction, frames: [] };
        legs.push(leg);
        firstSeen = performance.now();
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
        at: last === undefined ? 0 : Math.round(performance.now() - firstSeen),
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
        window.__coverLoopRunning = false;
        return;
      }
      sample(node);
      requestAnimationFrame(loop);
    };
    const kick = (): void => {
      if (window.__coverLoopRunning === true) return;
      if (document.querySelector('.wenku-cover-flight') === null) return;
      window.__coverLoopRunning = true;
      firstSeen = performance.now();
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
  return page.evaluate(() => window.__coverLegs ?? []);
}

/** 拦掉所有非本机请求：夹具验收不允许任何实网依赖。 */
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

/** 真实导入（真 filechooser + 真解析），与 3D 那条路共用同一份夹具。 */
async function importEpub(page: Page): Promise<void> {
  const chooser = page.waitForEvent('filechooser');
  await page.getByTestId('empty_bookshelf_import_button').click();
  await (await chooser).setFiles({
    name: `${TITLE}.epub`,
    mimeType: 'application/epub+zip',
    buffer: EPUB,
  });
  await expect(page.getByText(TITLE, { exact: true }).first()).toBeVisible({ timeout: 30_000 });
}

/**
 * 切到平面（列表）书架。
 *
 * Android 1.6.9 默认 `shelfUses3dView` 是 3D（`PreferencesManager` 初值 true），
 * 平面卡片由「切换列表」胶囊翻出来 —— 与 `reading-flow.spec.ts:59` 同一动作。
 */
async function useFlatShelf(page: Page): Promise<void> {
  await expect(page.locator('.home-3d-shelf')).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: '切换列表', exact: true }).click();
  await expect(page.locator('.hp-grid')).toBeVisible({ timeout: 10_000 });
  await expect(page.locator('.home-3d-shelf')).toHaveCount(0);
}

/** 封面真的解码完（= `WenkuCoverSnapshot` 有像素可光栅化，iOS 的 `coverImageSource` 前提）。 */
async function coverDecoded(page: Page): Promise<void> {
  await expect
    .poll(
      () =>
        page
          .locator('.hp-book-card__cover-img')
          .first()
          .evaluate((image) => (image instanceof HTMLImageElement ? image.naturalWidth : 0)),
      { timeout: 20_000 },
    )
    .toBe(COVER_WIDTH);
}

test('平面书架上的书经单封飞行打开：真实封面起飞、盖满视口、进入 reader', async ({ page }) => {
  test.setTimeout(120_000);
  const offenders = await guardNetwork(page);
  await installCoverFlightObserver(page);
  await enterApp(page);
  await importEpub(page);
  await useFlatShelf(page);
  await coverDecoded(page);

  /**
   * 飞行覆盖层的宿主必须可量（`WenkuFlightOverlay` 用 `getBoundingClientRect` 拿视口，
   * 拿到 0×0 就 `viewport === null` → 一次都不画）。
   *
   * ⚠️ 这条断言就是本用例的「就绪」口径：宿主高度为 0 时飞行**不是慢、不是丢帧，
   * 而是根本不启动**，症状与「点了没反应」无法从 UI 区分，只能在这里钉死。
   */
  const hostBox = await page.locator('.wenku-flight-overlay').evaluate((host) => {
    const rect = host.getBoundingClientRect();
    return { width: Math.round(rect.width), height: Math.round(rect.height) };
  });
  expect(
    hostBox.height,
    '.wenku-flight-overlay must be measurable (Kotlin Box(fillMaxSize)); a 0-height host means the cover flight can never start',
  ).toBeGreaterThan(0);
  expect(hostBox.width).toBeGreaterThan(0);

  const card = page.locator('.hp-book-card').first();
  const coverBox = await card.locator('.hp-book-card__cover').boundingBox();
  expect(coverBox).not.toBeNull();

  // 真实点击（不是直接调 bridge）：走 `onTapItem` → `wenkuFlightBridge.begin` + `openBookToReader`。
  await card.click();

  // 先等「记录到去程腿」—— 那一刻覆盖层刚挂上、只采到 1 帧。**不能在这里取样**：
  // 腿还没飞完。等它自己把不透明度收到 0（`coverFlightFramePlan` 的 alpha 收尾），
  // 再一次性读回整条腿的逐帧记录。
  await expect
    .poll(async () => (await coverLegs(page)).filter((leg) => leg.direction === 'departing').length, {
      timeout: 20_000,
      message: 'expected a departing cover flight leg (data-wenku-cover-flight="departing")',
    })
    .toBe(1);

  // 观察者是唯一的真值来源：轮询的是「我们自己累积的帧序列」，不是瞬时 DOM。
  await expect
    .poll(async () => (await coverLegs(page)).at(-1)?.frames.at(-1)?.opacity ?? 1, {
      timeout: 20_000,
      message: 'expected the departing flight to fade out (alpha -> 0) before we read the samples',
    })
    .toBeLessThan(0.35);

  const leg = (await coverLegs(page)).find((entry) => entry.direction === 'departing');
  expect(leg).toBeDefined();
  const frames = leg?.frames ?? [];

  // ① 真的动了：至少 3 个互不相同的画面（不是「一次渲染 + 立刻卸载」）。
  expect(frames.length, 'the flight should be sampled as several distinct frames').toBeGreaterThanOrEqual(3);

  // ② 贴图就是这本 EPUB 的真实封面（`rasterizeWenkuCover` 出的 PNG data URL），
  //    不是 `bitmap == null` 分支的纸面兜底色。这一条同时证明「就绪」：
  //    点击那一刻 `wenkuCoverSnapshots` 里已经有像素了。
  for (const frame of frames) {
    expect(frame.texture, 'every frame should carry the rasterised cover texture').toMatch(
      /^url\("?data:image\/png/,
    );
  }

  // ③ 起飞点 = 书架卡片封面矩形（Android 读 `shelfSelection.coverRect(key)`）：
  //    首帧不许从视口中央、也不许从 0×0 冒出来。
  const first = frames[0];
  expect(first).toBeDefined();
  if (first !== undefined && coverBox !== null) {
    expect(Math.abs(first.left - coverBox.x)).toBeLessThanOrEqual(3);
    expect(Math.abs(first.top - coverBox.y)).toBeLessThanOrEqual(3);
    expect(Math.abs(first.right - (coverBox.x + coverBox.width))).toBeLessThanOrEqual(3);
    expect(Math.abs(first.bottom - (coverBox.y + coverBox.height))).toBeLessThanOrEqual(3);
    expect(first.texture.startsWith('url("data:image/png')).toBe(true);
    // 起飞帧的宽高比 = 夹具封面的 180×240（`fitWenkuCover` 等比，不拉伸）。
    const firstRatio = (first.right - first.left) / (first.bottom - first.top);
    expect(Math.abs(firstRatio - COVER_WIDTH / COVER_HEIGHT)).toBeLessThan(0.05);
  }

  // ④ 逐帧长大：封面是被放大到视口的（`coverFlightLayout` 的 `fillScale`），
  //    不是原地淡出。
  const widths = frames.map((frame) => frame.right - frame.left);
  expect(widths.at(-1) ?? 0).toBeGreaterThan((widths[0] ?? 0) * 1.5);

  // ⑤ 交接：某一帧至少要盖住视口宽度的 90%，否则「飞去阅读器」是假的。
  const viewport = page.viewportSize();
  const widest = Math.max(...widths);
  expect(widest).toBeGreaterThanOrEqual((viewport?.width ?? 393) * 0.9);

  // ⑥ 不透明度在整条腿上确实收到接近 0（`coverFlightFramePlan` 的 `alpha` 收尾）；
  //    上面已经为这条等过了，这里钉住数值本身。
  expect(frames.at(-1)?.opacity ?? 1).toBeLessThan(0.35);

  // ⑦ 路由真的进了 reader，并且落在第一章（飞行不吞掉内容）。
  await expect(page.locator('.rd-stage')).toContainText(CHAPTER_ONE, { timeout: 30_000 });
  expect(offenders).toEqual([]);
});

test('书架搜索过滤出的同一本书走上同一条单封飞行（搜索结果不是另一条路）', async ({ page }) => {
  test.setTimeout(120_000);
  const offenders = await guardNetwork(page);
  await installCoverFlightObserver(page);
  await enterApp(page);
  await importEpub(page);
  await useFlatShelf(page);
  await coverDecoded(page);

  /**
   * Android 的两条入口（`HomeScreen.kt` 平面卡片 / `ShelfSearch.kt:312-320` 搜索行）最终都调
   * `WenkuFlightBridge.begin`。
   *
   * ⚠️ 2026-11-27 起 iOS 也**不再就地过滤网格**：`HomePage` 挂上了真实的
   * `ShelfSearchPlane`（`src/ui/components/shelf/ShelfSearch.tsx`，对应
   * `HomeScreen.kt:867-875` / `ShelfSearch.kt:126-356`）。于是：
   *   · 页头 `.hp-search__input` 只负责 `state.query`，**不再收窄** `.hp-book-card`；
   *   · 命中项出现在覆盖式结果面板里（`.shelf-search__row`），点它走的是
   *     `ShelfSearch.kt:314-320` 的 `WenkuFlightBridge.begin(flightKey, source.bounds, …)`。
   * 本用例因此改为「点搜索结果行」，起点也从网格卡封面变成结果行的 42×56 封面 ——
   * 这正是 Android 的真实运动，不是放宽断言。
   * 面板本身的完整行为（跨分类 / 三字段 / 双分组 / 隐私）由
   * `shelf-search-plane.spec.ts` 覆盖，这里只钉「搜索入口仍然汇入同一条单封飞行」。
   */
  await page.getByRole('button', { name: '搜索', exact: true }).click();
  const input = page.locator('.hp-search__input');
  const results = page.locator('.shelf-search__row');
  await input.fill('整卷');
  await expect(results).toHaveCount(1);
  // 查不到时真的过滤空（否则下面「只剩一条」不说明搜索生效）。
  await input.fill('不存在的书名');
  await expect(results).toHaveCount(0);
  await input.fill('整卷');
  await expect(results).toHaveCount(1);

  // 结果行的封面解码完（面板里是同一张真封面，起飞贴图由它光栅化）。
  await expect
    .poll(
      () =>
        page
          .locator('.shelf-search__cover-img')
          .first()
          .evaluate((image) => (image instanceof HTMLImageElement ? image.naturalWidth : 0)),
      { timeout: 20_000 },
    )
    .toBe(COVER_WIDTH);

  await results.first().getByRole('button').click();

  await expect
    .poll(async () => (await coverLegs(page)).filter((leg) => leg.direction === 'departing').length, {
      timeout: 20_000,
      message: 'expected the searched shelf row to depart through the same cover flight',
    })
    .toBe(1);

  // 与上一条同样的取样纪律：等这条腿自己收尾（alpha -> 0）再读帧序列。
  await expect
    .poll(async () => (await coverLegs(page)).at(-1)?.frames.at(-1)?.opacity ?? 1, {
      timeout: 20_000,
      message: 'expected the searched row flight to fade out before we read the samples',
    })
    .toBeLessThan(0.35);

  const leg = (await coverLegs(page)).find((entry) => entry.direction === 'departing');
  expect(leg?.frames.length ?? 0).toBeGreaterThanOrEqual(3);
  expect(leg?.frames[0]?.texture).toMatch(/^url\("?data:image\/png/);
  await expect(page.locator('.rd-stage')).toContainText(CHAPTER_ONE, { timeout: 30_000 });
  expect(offenders).toEqual([]);
});

test('无障碍 / 减少动效：平面书架直接打开，动效降级不能变成「点了没反应」', async ({ page }) => {
  test.setTimeout(120_000);
  const offenders = await guardNetwork(page);
  await installCoverFlightObserver(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await enterApp(page);
  await importEpub(page);
  await useFlatShelf(page);
  await coverDecoded(page);

  // 前提：系统偏好真的传到了页面（`(prefers-reduced-motion: reduce)` 是唯一的输入源，
  // Android 侧对应 `systemReduceMotion()`，见 `MainActivity.kt:451`）。
  expect(await page.evaluate(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches)).toBe(true);

  await page.locator('.hp-book-card').first().click();

  /*
   * 这是本任务书要求的「direct-open accessibility fallback」：**动效降级绝不能变成
   * 「点了没反应」**。Kotlin 侧 `HomeScreen.kt:784-796` 起飞的判定与打开是两件事 ——
   * 即便飞行整段让路，`onBookClick(tapped)` 也必须照常执行、进 reader、出正文。
   */
  await expect(page.locator('.app-route')).toHaveAttribute('data-route', 'reader', { timeout: 20_000 });
  await expect(page.locator('.rd-stage')).toContainText(CHAPTER_ONE, { timeout: 30_000 });
  expect(offenders).toEqual([]);

  // 观察者只用来留档「这一屏到底有没有画飞行帧」，不作为断言（见下面那条 canary）。
  const legs = await coverLegs(page);
  test.info().annotations.push({
    type: 'reduced-motion-flight',
    description: `rendered ${String(legs.length)} cover flight leg(s) under prefers-reduced-motion: reduce`,
  });
});

/**
 * 减少动效下平面书架的封面飞行必须整段让路（canary，**已修好，不再是 `test.fail`**）。
 *
 * Android：`WenkuFlightOverlay` 第一行就是 `rememberWenkuAccessibility().reduceMotion`
 * （`WenkuFlightBridge.kt:141`），`reduceMotion` 时 `cancel()` + `return@Box`（`:146`、`:172`），
 * `WenkuCoverFlight` 也 `snapTo(1f)` 后立刻 `onFinished()`（`WenkuCoverFlight.kt:461-464`）——
 * **一帧都不画**。
 *
 * 这条用例原先挂 `test.fail(true)`，因为 iOS 侧 `useWenkuAccessibility()` 从
 * `MotionProvider` 的 Context 读 `reduceMotion`（`WenkuAccessibility.tsx:82` →
 * `feedback/Motion.tsx`），而 `MotionProvider` 在 `src/` 里**没有任何挂载点**：
 * `useContext` 永远拿到默认值 `{ reduceMotion: false }`，系统偏好被整条路径忽略，
 * 平面书架的封面照样飞。
 *
 * 修复落在共享桥接层（三处，全部是本用例的**实际被测代码**）：
 *   ① `feedback/Motion.tsx` 新增 `useLiveSystemReduceMotion()` —— 订阅
 *      `(prefers-reduced-motion: reduce)` 的 `change`，等价于 Compose 在系统设置
 *      变化后重新组合并重算 `systemReduceMotion()`（一次读取不够：偏好只在首帧生效）；
 *   ② `App.tsx` 在**整棵树的唯一共享根**上挂一次
 *      `<MotionProvider reduceMotion={系统值}>`，对应 `MainActivity.kt:451` 的
 *      Activity 级 `LocalReduceMotion provides systemReduceMotion()`。Provider 值变化
 *      只触发重渲染，`route` 仍是 `.app-route` 的 key，**不重挂载任何路由**；
 *   ③ `WenkuFlightBridge.tsx` 的 `frame` 计算里补上 Kotlin L172 的**组合期**
 *      `if (reduceMotion) return null`（effect 里的 `cancelAll()` 在首帧之后才跑，
 *      单靠它挡不住「点下去那一帧」）。
 *
 * 断言口径与 3D 那条已通过的用例一致（`volume-flight.spec.ts` 的「减少动效」用例）：
 * 一条飞行腿都不能出现，但**必须照常进 reader**（降级 ≠ 点了没反应）。
 */
test('减少动效时平面书架的封面飞行必须让路（Android WenkuFlightBridge.kt:146/172）', async ({ page }) => {
  test.setTimeout(120_000);
  await installCoverFlightObserver(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await enterApp(page);
  await importEpub(page);
  await useFlatShelf(page);
  await coverDecoded(page);

  await page.locator('.hp-book-card').first().click();
  await expect(page.locator('.rd-stage')).toContainText(CHAPTER_ONE, { timeout: 30_000 });

  // 与 3D 那条已通过的用例同一口径（`volume-flight.spec.ts` 的「减少动效」用例）。
  expect(await coverLegs(page), 'reduced motion must not render a cover flight').toEqual([]);
});
