import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

const EPUB = readFileSync(new URL('../../parity/fixtures/volume-flight-parity.epub', import.meta.url));
const TITLE = '整卷飞行验收';
/** 夹具里真实封面的像素尺寸；`coverImage.width/height` 必须与它一致。 */
const COVER_WIDTH = 180;
const COVER_HEIGHT = 240;
/** 第一章正文首句 —— 只用来确认路由真的进了 reader，不是停在书架上。 */
const CHAPTER_ONE = '书架把这本书端起来的那一刻，封面先离开，整卷随后跟上。';
/**
 * 没有原始封面的 TXT：导入后 `coverUri === null`，书架上画的是
 * `generatedCoverPlan` 的印刷封面（Android `ArchiveShelf.kt:275-293` 的
 * `generateShelfCover`）。它**必须照样起飞**，贴图就是同一张印刷封面的 SVG。
 */
const PLAIN_TXT = readFileSync(new URL('../../parity/fixtures/readingRoundTrip.txt', import.meta.url));
const PLAIN_TXT_TITLE = '无封面回退';
/** TXT 第一章正文首句 —— 确认「生成了封面」没有把阅读内容挤掉。 */
const PLAIN_TXT_BODY = '真正从本地 TXT';

/** 交接点那一帧封面面的实测几何（在页面内、那一帧就量，不能事后补测）。 */
interface HandoffFace {
  readonly progress: number;
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly viewportWidth: number;
  readonly viewportHeight: number;
  readonly viewBox: string | null;
  /** SVG `width` 属性（= plan 的 `round(coverWidth)`，未乘飞行缩放）。 */
  readonly plannedWidth: number;
  /** SVG `height` 属性（= plan 的 `round(body)`）。 */
  readonly plannedHeight: number;
}

interface FlightLeg {
  readonly key: string | null;
  readonly direction: string | null;
  /** 封面面（`image.wenku-volume-flight__cover-image`）实际画的 `href`。 */
  readonly cover: string | null;
  /** 书脊包裹用的同一条 URL —— 两端必须来自同一份快照。 */
  readonly wrap: string | null;
  /** 封面面的目标矩形（plan 的 `cover.bitmap.destination`），用来核对两条腿同一张图。 */
  readonly face: string | null;
  /** 前进交接点（`ARRIVE_P = .78`）那一帧的实测几何；只有去程会填。 */
  readonly handoff: HandoffFace | null;
  readonly progress: number[];
}

declare global {
  interface Window {
    __volumeFlightLegs?: FlightLeg[];
  }
}

/** `VOLUME_ARRIVE_P`（`WenkuVolumeFlight.kt` 的 `ARRIVE_P = .78f`）。 */
const ARRIVE_P = 0.78;

/**
 * 在页面里装记录器。用 `addInitScript` 而不是 `evaluate`：覆盖层可能在首个断言之前
 * 就已经飞完并卸载，装晚了什么都抓不到。
 *
 * 交接点几何必须在**这一帧**量（`getBoundingClientRect` 在 MutationObserver 回调里
 * 已经拿到布局，是有效的），不能等测试代码事后补测 —— 覆盖层在 `.78` 只钉住到阅读器
 * 加载完成，随后就飞到 1 并卸载，事后再查只剩空 DOM。
 */
async function installFlightRecorder(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const arriveP = 0.78;
    const legs: FlightLeg[] = [];
    window.__volumeFlightLegs = legs;
    const measureHandoff = (svg: Element, progress: number): HandoffFace | null => {
      const image = svg.querySelector('image.wenku-volume-flight__cover-image');
      if (image === null || Math.abs(progress - arriveP) > 0.005) return null;
      const rect = image.getBoundingClientRect();
      return {
        progress,
        left: rect.left,
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
        viewBox: svg.getAttribute('viewBox'),
        plannedWidth: Number(image.getAttribute('width')),
        plannedHeight: Number(image.getAttribute('height')),
      };
    };
    const record = (svg: Element): void => {
      const key = svg.getAttribute('data-volume-key');
      const direction = svg.getAttribute('data-volume-direction');
      const faceImage = svg.querySelector('image.wenku-volume-flight__cover-image');
      const cover = faceImage?.getAttribute('href') ?? null;
      const wrap =
        [...svg.querySelectorAll('image')].find(
          (image) => !image.classList.contains('wenku-volume-flight__cover-image'),
        )?.getAttribute('href') ?? null;
      const face =
        faceImage === null
          ? null
          : `${faceImage.getAttribute('width')}x${faceImage.getAttribute('height')}`;
      const progress = Number(svg.getAttribute('data-volume-progress'));
      const handoff = direction === 'open' ? measureHandoff(svg, progress) : null;
      const previous = legs[legs.length - 1];
      if (
        previous?.key === key &&
        previous.direction === direction &&
        previous.cover === cover &&
        previous.wrap === wrap
      ) {
        if (previous.progress.at(-1) !== progress) previous.progress.push(progress);
        if (handoff !== null && previous.handoff === null) {
          // 同一腿第二次进交接窗口（重试/resume）：保留第一次的实测值。
          legs[legs.length - 1] = { ...previous, handoff };
        }
        return;
      }
      legs.push({ key, direction, cover, wrap, face, handoff, progress: [progress] });
    };
    const scan = (root: ParentNode): void => {
      for (const svg of root.querySelectorAll('svg[data-volume-key]')) record(svg);
    };
    new MutationObserver((records) => {
      for (const mutation of records) {
        if (mutation.type === 'attributes' && mutation.target instanceof Element) {
          if (mutation.target.matches('svg[data-volume-key]')) record(mutation.target);
          continue;
        }
        for (const node of mutation.addedNodes) {
          if (node instanceof Element) {
            if (node.matches('svg[data-volume-key]')) record(node);
            scan(node);
          }
        }
      }
    }).observe(document, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['data-volume-key', 'data-volume-direction', 'data-volume-progress'],
    });
  });
}

async function flightLegs(page: Page): Promise<FlightLeg[]> {
  return page.evaluate(() => window.__volumeFlightLegs ?? []);
}

async function enterApp(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.getByTestId('onboarding_screen')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('onboarding_skip_button').click();
  await expect(page.locator('.main-shell')).toBeVisible({ timeout: 15_000 });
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

async function importFile(page: Page, name: string, mimeType: string, buffer: Buffer): Promise<void> {
  const chooser = page.waitForEvent('filechooser');
  await page.getByTestId('empty_bookshelf_import_button').click();
  await (await chooser).setFiles({ name, mimeType, buffer });
  await expect(page.getByText(name.replace(/\.[^.]+$/, ''), { exact: true }).first()).toBeVisible({
    timeout: 30_000,
  });
}

async function coverDecodes(page: Page, src: string): Promise<{ width: number; height: number; center: number[] }> {
  return page.evaluate(
    (source) =>
      new Promise<{ width: number; height: number; center: number[] }>((resolve, reject) => {
        const image = new Image();
        image.onload = () => {
          const canvas = document.createElement('canvas');
          canvas.width = image.naturalWidth;
          canvas.height = image.naturalHeight;
          const context = canvas.getContext('2d');
          if (context === null) {
            reject(new Error('Canvas context unavailable'));
            return;
          }
          context.drawImage(image, 0, 0);
          const center = context.getImageData(Math.floor(canvas.width / 2), Math.floor(canvas.height / 2), 1, 1);
          resolve({ width: canvas.width, height: canvas.height, center: Array.from(center.data) });
        };
        image.onerror = () => reject(new Error(`cover did not decode: ${source.slice(0, 48)}`));
        image.src = source;
      }),
    src,
  );
}

interface HandoffFace {
  readonly progress: number;
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly viewportWidth: number;
  readonly viewportHeight: number;
  readonly viewBox: string | null;
  /** SVG `width` 属性（= plan 的 `round(coverWidth)`，未乘飞行缩放）。 */
  readonly plannedWidth: number;
  /** SVG `height` 属性（= plan 的 `round(body)`）。 */
  readonly plannedHeight: number;
}

/**
 * 交接点那一帧：封面面必须**盖满视口**，并且**按 Android 的既有几何居中**。
 *
 * 几何不在这里事后量，而是由页面内的记录器在进度落在 `.78` 窗口时**当帧**抓下来
 * （`FlightLeg.handoff`）。覆盖层在 `.78` 只钉住到阅读器加载完成，随后就飞到 1 并卸载，
 * 事后再查 DOM 只剩空盒子。
 *
 * 「居中」的具体口径（两端逐值一致，不是 iOS 偏差）：
 *   · `p = .78` 时 `thicknessScale = 0`，`poseAt` 用**未夹取**的厚度反解 `ox`
 *     （`ShelfVolumeRender.kt:156`），而 `drawVolume` 的封面矩阵按**夹取后**的
 *     `t = max(…, 2f)`（`:325`）平移；
 *   · 两者相差 `2px`，再乘本帧缩放 —— 所以封面面中心比视口中心右移 `2 × scale`，
 *     纵向是严格的 0。
 * 断言 `2 × scale` 而不是 0：后者会把 Android 也判成错，属于把夹具写死成想象的数。
 */
function expectCenteredAndFilling(face: HandoffFace | null): void {
  expect(face, 'the recorder should have captured the ARRIVE_P frame').not.toBeNull();
  if (face === null) return;
  expect(face.progress).toBeCloseTo(ARRIVE_P, 2);

  // 缩放就是「贴图被放大到填满视口」的那个值：可从实际矩形反读，不依赖 plan 内部。
  const measuredScale = (face.right - face.left) / face.plannedWidth;
  const fill = Math.max(face.viewportWidth / face.plannedWidth, face.viewportHeight / face.plannedHeight);
  expect(Math.abs(measuredScale - fill), 'the face should be scaled by fillScale').toBeLessThan(0.05);

  // ① 四条边都盖住视口（`fillScale` 用 max = 裁切，不留底色）。
  expect(face.left, 'face should cover the left edge').toBeLessThanOrEqual(1);
  expect(face.top, 'face should cover the top edge').toBeLessThanOrEqual(1);
  expect(face.right, 'face should cover the right edge').toBeGreaterThanOrEqual(face.viewportWidth - 1);
  expect(face.bottom, 'face should cover the bottom edge').toBeGreaterThanOrEqual(face.viewportHeight - 1);

  // ② 纵向严格居中（`oy` 的反解与绘制用同一个 `topInset`）。
  expect(
    Math.abs((face.top + face.bottom) / 2 - face.viewportHeight / 2),
    'face should be vertically centred',
  ).toBeLessThanOrEqual(1.5);

  // ③ 横向居中，误差只允许来自书脊 2px 下限 × 缩放。
  const spineFloorOffset = 2 * measuredScale;
  const centreX = (face.left + face.right) / 2;
  expect(
    Math.abs(centreX - face.viewportWidth / 2 - spineFloorOffset),
    `face centre x=${String(centreX)} should be viewport centre + ${String(spineFloorOffset)} (spine 2px floor × scale)`,
  ).toBeLessThanOrEqual(1.5);

  // 视口就是 SVG 坐标系：`viewBox` 必须等于视口尺寸，否则「铺满」是假的。
  const viewBox = (face.viewBox ?? '').split(/\s+/).map(Number);
  expect(viewBox[2], 'SVG viewBox width should be the viewport width').toBeCloseTo(face.viewportWidth, 0);
  expect(viewBox[3], 'SVG viewBox height should be the viewport height').toBeCloseTo(face.viewportHeight, 0);
}

test('3D 书架上的非漫画书经整卷飞行打开，并带同一张封面归位', async ({ page }) => {
  test.setTimeout(150_000);
  const offenders = await guardNetwork(page);
  await installFlightRecorder(page);
  await enterApp(page);
  await importFile(page, `${TITLE}.epub`, 'application/epub+zip', EPUB);

  // 默认就是 3D 书架（`use3dShelf` 初值 true，与 Android PreferencesManager 一致）。
  const shelf = page.locator('.home-3d-shelf');
  await expect(shelf).toBeVisible({ timeout: 20_000 });
  const stage = shelf.getByRole('listbox', { name: '3D 书架' });
  await expect(stage).toBeVisible();
  const book = stage.getByRole('option', { selected: true });
  await expect(book).toHaveAttribute('data-book-id', /\d+/);
  const bookId = await book.getAttribute('data-book-id');
  await expect.poll(() => book.locator('img').evaluate(
    (image) => image instanceof HTMLImageElement ? image.naturalWidth : 0,
  )).toBe(COVER_WIDTH);

  // 键盘 Enter 与槽位点击走同一条 `openAt(activeIndex)`（`resolveTap` 的 openActive 分支）。
  await stage.press('Enter');

  await expect
    .poll(async () => (await flightLegs(page)).find((leg) => leg.direction === 'open')?.progress.at(-1) ?? 0)
    .toBeGreaterThanOrEqual(0.78);

  const legs = await flightLegs(page);
  const open = legs.find((leg) => leg.direction === 'open');
  expect(open).toBeDefined();
  expect(open?.direction).toBe('open');
  expect(open?.key).toBe(bookId);
  expect(open?.cover).toBeTruthy();
  // 契约：自包含 data URL 或可复用的持久 URL；**绝不能**是书架持有的 blob URL。
  expect(open?.cover?.startsWith('blob:')).toBe(false);
  expect(/^(data:image\/|https?:\/\/)/.test(open?.cover ?? '')).toBe(true);
  // 书脊包裹用的是**同一张**快照（不是另取一份）。
  expect(open?.wrap).toBe(open?.cover);

  // 快照必须是这本 EPUB 的真实封面（180×240），不是占位图。
  const decoded = await coverDecodes(page, open?.cover ?? '');
  expect(decoded).toEqual({ width: COVER_WIDTH, height: COVER_HEIGHT, center: [232, 178, 58, 255] });
  expect(open?.progress[0]).toBeLessThan(0.4);

  // 交接点那一帧：封面面居中且盖住整个视口（几何由页面记录器当帧抓取）。
  expectCenteredAndFilling(open?.handoff ?? null);

  // 路由真的进了 reader，并且落在第一章。
  await expect(page.locator('.rd-stage')).toContainText(CHAPTER_ONE, { timeout: 30_000 });

  // 归位：从阅读器返回书架，覆盖层要反向再画一次同一本、同一张封面。
  await page.locator('.rd-stage').tap();
  await page.getByRole('button', { name: '返回', exact: true }).click();
  await expect
    .poll(
      async () => (await flightLegs(page)).find((leg) => leg.direction === 'return')?.progress.at(-1) ?? 1,
      {
        timeout: 20_000,
        message: 'expected the volume to fly back with data-volume-direction="return"',
      },
    )
    .toBeLessThan(0.2);

  const back = (await flightLegs(page)).find((leg) => leg.direction === 'return');
  expect(back?.direction).toBe('return');
  expect(back?.key).toBe(bookId);
  expect(back?.progress[0]).toBeGreaterThan(0.5);
  // 归位沿用去程那一份快照（引用上就是同一个 src），不是重新解析、更不是 blob。
  expect(back?.cover).toBe(open?.cover);
  expect(back?.wrap).toBe(open?.wrap);
  expect(back?.face).toBe(open?.face);
  expect(back?.cover?.startsWith('blob:')).toBe(false);

  // 回到书架，并且还是 3D 形态（不是被回落成列表）。
  await expect(shelf).toBeVisible({ timeout: 20_000 });
  expect(offenders).toEqual([]);
});

test('减少动效：不飞行，直接进阅读器（整卷飞行必须让路）', async ({ page }) => {
  test.setTimeout(120_000);
  const offenders = await guardNetwork(page);
  await installFlightRecorder(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await enterApp(page);
  await importFile(page, `${TITLE}.epub`, 'application/epub+zip', EPUB);

  const stage = page.locator('.home-3d-shelf').getByRole('listbox', { name: '3D 书架' });
  await expect(stage).toBeVisible({ timeout: 20_000 });
  // 先确认「减少动效」这两个消费者都真的看到了系统偏好：
  // ① 书架自己的 `useWenkuReducedMotion`（`data-reduce-motion`）；
  // ② 覆盖层的 `useWenkuAccessibility`（同一份 `matchMedia`）。
  await expect(page.locator('.home-3d-shelf')).toHaveAttribute('data-reduce-motion', 'true');
  expect(
    await page.evaluate(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches),
  ).toBe(true);

  await stage.press('Enter');

  // Kotlin `if (a11y.reduceMotion || !launchVolume(...)) { onBookClick(book); return }`：
  // 减少动效时**一次都不起飞**，但绝不能出现「点了没反应」。
  await expect(page.locator('.rd-stage')).toContainText(CHAPTER_ONE, { timeout: 30_000 });
  expect(await flightLegs(page)).toEqual([]);
  expect(offenders).toEqual([]);
});

test('没有原始封面的 TXT 用生成的印刷封面起飞、归位，并用同一张 SVG 面图', async ({ page }) => {
  test.setTimeout(150_000);
  const offenders = await guardNetwork(page);
  await installFlightRecorder(page);
  await enterApp(page);
  await importFile(page, `${PLAIN_TXT_TITLE}.txt`, 'text/plain', PLAIN_TXT);

  const shelf = page.locator('.home-3d-shelf');
  await expect(shelf).toBeVisible({ timeout: 20_000 });
  const stage = shelf.getByRole('listbox', { name: '3D 书架' });
  await expect(stage).toBeVisible();
  const book = stage.getByRole('option', { selected: true });
  await expect(book).toHaveAttribute('data-book-id', /\d+/);
  const bookId = await book.getAttribute('data-book-id');
  // 前提：这本书真的没有原始封面（书架上没有 `<img>`，画的是印刷封面）。
  await expect(book.locator('img')).toHaveCount(0);
  await expect(book.getByTestId('wenku-cover-art')).toBeVisible();

  await stage.press('Enter');

  await expect
    .poll(async () => (await flightLegs(page)).find((leg) => leg.direction === 'open')?.progress.at(-1) ?? 0)
    .toBeGreaterThanOrEqual(0.78);

  const legs = await flightLegs(page);
  const open = legs.find((leg) => leg.direction === 'open');
  expect(open).toBeDefined();
  expect(open?.direction).toBe('open');
  expect(open?.key).toBe(bookId);
  // 贴图是**生成封面**的 SVG data URL（`shelfCoverImage.generatedCoverImage`），不是 blob。
  expect(open?.cover?.startsWith('data:image/svg+xml')).toBe(true);
  expect(open?.cover?.startsWith('blob:')).toBe(false);
  // 书脊包裹用的是同一张 SVG 面图（不是另找一张）。
  expect(open?.wrap).toBe(open?.cover);
  // 印刷封面就是这本书的：书名就画在 SVG 里。
  const svg = decodeURIComponent(open?.cover ?? '');
  expect(svg).toContain(PLAIN_TXT_TITLE);
  expect(svg).toContain('<svg');
  const declaredWidth = Number(/<svg[^>]*\bwidth="(\d+)"/.exec(svg)?.[1] ?? 0);
  const declaredHeight = Number(/<svg[^>]*\bheight="(\d+)"/.exec(svg)?.[1] ?? 0);
  expect(declaredWidth).toBeGreaterThan(0);
  expect(declaredHeight).toBeGreaterThan(0);
  // 内联尺寸必须真的能解码成一张有宽高的图（不是解析失败的空白）。
  const generated = await coverDecodes(page, open?.cover ?? '');
  // `coverBitmapSize` 把生成封面限制在 64..288 × 64..512，且是竖版（书封面的比例）。
  expect(generated.width).toBeGreaterThanOrEqual(64);
  expect(generated.width).toBeLessThanOrEqual(288);
  expect(generated.height).toBeGreaterThanOrEqual(64);
  expect(generated.height).toBeLessThanOrEqual(512);
  expect(generated.height).toBeGreaterThan(generated.width);
  // 解码出的像素尺寸必须就是 SVG 自己声明的那张（不是被拉伸/缩放的另一份）。
  expect(generated.width).toBe(declaredWidth);
  expect(generated.height).toBe(declaredHeight);
  // 封面面的目标矩形 = plan 的 destination（`cover × body`），与快照比例同源。
  expect(open?.face).toBeTruthy();

  // 交接点那一帧：同一张印刷封面居中且盖住整个视口（当帧抓取）。
  expectCenteredAndFilling(open?.handoff ?? null);

  // 阅读内容没被「生成的封面」挤掉：TXT 正文照常出现。
  await expect(page.locator('.rd-stage')).toContainText(PLAIN_TXT_BODY, { timeout: 30_000 });

  // 归位：回到书架时画的还是**同一张** SVG 面图。
  await page.locator('.rd-stage').tap();
  await page.getByRole('button', { name: '返回', exact: true }).click();
  await expect
    .poll(
      async () => (await flightLegs(page)).find((leg) => leg.direction === 'return')?.progress.at(-1) ?? 1,
      {
        timeout: 20_000,
        message: 'expected the generated cover to fly back with data-volume-direction="return"',
      },
    )
    .toBeLessThan(0.2);

  const back = (await flightLegs(page)).find((leg) => leg.direction === 'return');
  expect(back?.direction).toBe('return');
  expect(back?.key).toBe(bookId);
  expect(back?.progress[0]).toBeGreaterThan(0.5);
  expect(back?.cover).toBe(open?.cover);
  expect(back?.wrap).toBe(open?.wrap);
  expect(back?.face).toBe(open?.face);
  expect(back?.cover?.startsWith('blob:')).toBe(false);

  await expect(shelf).toBeVisible({ timeout: 20_000 });
  expect(offenders).toEqual([]);
});
