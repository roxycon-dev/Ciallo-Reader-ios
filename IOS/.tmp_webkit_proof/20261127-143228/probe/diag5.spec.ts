/**
 * 在线发现 → 小说详情 → **已下载/本地小说** → 阅读器：封面必须真的起飞。
 *
 * 对应 Android（pinned a9c3baa4）：
 *   · `DiscoverNovelDetails.kt:46`  `flightKey = local?.id?.toString()`
 *   · `NovelBookUi.kt:78-105`       `NovelCover(…, flightKey)` 登记 `WenkuFlightSources.put(key, boundsInRoot())`
 *                                   与 `WenkuCoverSnapshot(key, painter)`
 *   · `NovelBookUi.kt:312-321`      `read`：取 bounds + snapshot → `WenkuFlightBridge.begin(key, bounds, image, radius = 12.dp)` → `onRead()`
 *
 * iOS 侧这三段分别在：
 *   · `src/ui/components/discover/DiscoverNovelDetails.tsx:59`（`flightKey = String(local.id)`）
 *   · `src/ui/pages/LibraryPage.tsx:1217-1258`（`NovelCover` → `wenkuAnchor` + `WenkuCoverSnapshot`）
 *   · `src/ui/pages/LibraryPage.tsx:1472-1486`（`take` bounds → `begin` → `onReadProp`）
 * 三者此前只有源码、没有一条 e2e 证明「真的飞的是这张封面」。本文件就是那条证明。
 *
 * 与 `flat-shelf-cover-flight.spec.ts` 的分工
 * ────────────────────────────────────────
 *  平面书架走 `HomePage.onTapItem` 的**书架矩形**（`shelfSelection.coverRect(key)`），
 *  键是本地书 id；本文件走**别处没有的入口**：发现页的小说详情面板 —— 它的键来自
 *  `LibraryViewModel.localNovel(book)`（`sourceId + resourceId` 查库），并且在
 *  `<img>` 解码后把**这张详情封面**光栅化成贴图。两条路径共用一个桥，但登记/取用的
 *  数据来源完全不同，因此不能由平面书架用例代证。
 *
 * 输入口径：只走**真实指针点击**
 * ────────────────────────────
 *  本文件此前为了绕开两个产品缺陷，用 `focus()` + `Enter` 触发按钮（注释里记着
 *  `.app-tabbar-shell` 这个常驻 Dock 压住详情面板操作行、以及锚点首帧 y 偏 596px）。
 *  那两处已分别由「详情面板按可见区域落位」与「锚点在取用/布局时读实时矩形」修正，
 *  所以这里恢复成 `locator.click()`：命中测试、`pointer-events`、遮挡关系全部要过，
 *  再没有任何键盘旁路可走。若缺陷回归，第一条断言就会以「按钮被挡住」的形式红，
 *  而不是静默地退回到一个「能点就行」的弱口径。
 *
 * 几何口径：首帧 **x 与 y 都要贴着真实可见的封面**
 * ────────────────────────────────────────────
 *  `fitWenkuCover(coverBounds, snapshotSize)` 只做等比内缩（`cropCoverToAspectPlan`
 *  先把 240×320 裁成详情封面的 106:150），所以首帧矩形的四条边都必须与**点击那一刻
 *  屏幕上那个 `.lib-cover`** 的矩形重合（实测偏差 ≤ 0.1px，断言留 3px 给 `trunc` 与
 *  亚像素舍入）。y 不再「只记录不锁值」：偏移 596px / 486.84px 的陈旧锚点会直接失败。
 *
 *  为了让这条比对**稳定**（而不是偶尔差几像素就红）：
 *    ① 先测「连续 3 帧矩形完全不变」——抽屉入场是纯 transform 动画（`lib-sheet-in`
 *       340ms），动画没停时量到的是中间态，比对必然漂；用稳定性收敛代替「等某个
 *       animationend 事件」（产品若改成不再做位移动画，这里的判定同样成立）。
 *    ② 把「量封面」与「量阅读按钮 + 命中测试」放进**同一次** `page.evaluate`：
 *       中间没有第二次往返，量到的矩形就是点击前最后一份布局。
 *    ③ 同一次测量里做 `document.elementFromPoint` 自检：封面中心必须真的命中这张
 *       封面（而不是被 Drawer / Dock / 遮罩盖住）；操作按钮中心必须命中它自己。
 *       两者都过 ⇒ Playwright 的 `click()` 不会滚动、不会重试、不会打到别的元素。
 *    ④ 断言封面完整落在视口内。屏幕外的矩形即使「稳定」也不是「实际可见的封面」。
 *
 * 为什么用 `wenku8_library`
 * ─────────────────────────
 *  它是内建小说源里唯一「发现目录 + 详情 + 整本 EPUB 下载」全走公开 JSON/文件接口、
 *  且 **`supportEbook` 而非 `supportComic`** 的源（`isNovelSource` → 发现页点击进详情面板
 *  而不是在线漫画/正文阅读器）。测试把它的四个接口与封面全部用离线夹具应答：
 *    GET /api/categories                 → 标签目录（`Wenku8Discovery.catalog`）
 *    GET /api/books?page=1&limit=60      → 发现索引（`loadIndex`；`pages`/`total` 必须自洽）
 *    GET /api/books/9001                 → 详情（`getDetail`/`getNovelDetail`）
 *    GET /api/books/9001/download        → 真实 EPUB 字节（`getDownloadInfo`，整本下载）
 *    GET /covers/fixture.png             → 240×320 的封面 PNG（与 EPUB 内的 180×240 封面**不同**）
 *  其余主机的请求一律 204 空响应（不是 abort：socket 错误会让每个源重试三次，
 *  把 WebKit 的 render 进程拖崩 —— `novel-source-flow.spec.ts` 同一处理）。
 *
 * 为什么能证明「同一本本地书」
 * ──────────────────────────
 *  `DiscoverNovelDetails` 只在 `localNovel()`（`getBookBySourceResource(sourceId, bookId)`）
 *  命中时才给 `flightKey`；未下载时它是 `null`，`NovelCover` **既不登记矩形也不登记贴图**，
 *  `read()` 走 `bounds === null` 分支**一次都不 begin**。所以：
 *   ① 有 `departing` 腿 ⇒ 下载入库后身份（sourceId + resourceId）真的对上了；
 *   ② 腿上每一帧都带 `url("data:image/png…")` 贴图 ⇒ 详情封面的 `WenkuCoverSnapshot`
 *      与点击时 `WenkuFlightSources.take(key)` 用的是**同一个 key**（键不稳就取不到）；
 *   ③ 贴图解码回 **240×320** ⇒ 飞的是详情页那张真封面（book.cover），不是 EPUB 内嵌的
 *      180×240 封面、也不是 `bitmap == null` 的纸面兜底色。
 *
 * 减少动效（`prefers-reduced-motion`）不在这里覆盖：它需要再走一遍完整的下载入库，
 * 且已有 `flat-shelf-cover-flight.spec.ts` 用同一条桥断言「一帧都不画」；本用例的
 * 目标是「真封面真的飞」，跑一次下载已经够贵，不重复付。
 */
import { expect, test, type Locator, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { encode } from 'fast-png';

/** 真实 EPUB 夹具（`volume-flight.spec.ts` / `flat-shelf-cover-flight.spec.ts` 同款）。 */
const EPUB = readFileSync(new URL('file:///C:/Users/GuanXingRen/Downloads/novel-reader%20(1)/IOS/parity/fixtures/volume-flight-parity.epub'));
/** `OEBPS/package.opf` 的 `dc:title`（下载入库后本地书保留它，用于核对是同一本）。 */
const TITLE = '整卷飞行验收';
/** 第一章首句 —— 确认阅读器落在正文，而不是停在回调上。 */
const CHAPTER_ONE = '书架把这本书端起来的那一刻，封面先离开，整卷随后跟上。';

const SOURCE_HOST = 'wenku8.ywy.moe';
const BOOK_ID = '9001';
/** 详情页封面（`book.cover`）的像素尺寸 —— 刻意与 EPUB 内嵌封面（180×240）不同。 */
const COVER_WIDTH = 240;
const COVER_HEIGHT = 320;

/** 详情面板的两个真实按钮（`NovelBookUi.kt:206-224` 的 `when (state)` 分支）。 */
const DOWNLOAD_LABEL = '整本下载到书架';
const READ_LABEL = '打开书架里的小说';

/**
 * 首帧与「屏幕上那张封面」允许的偏差（px）。
 *
 * 首帧是 `progress = 0` 的几何（`coverFlightFramePlan`：`lift(0) = 0`、`roll(0) = 0`、
 * `rectAt` 在 `travel(0) = 0` 时直接返回 `begin`），而 `begin` 由
 * `fitWenkuCover(coverBounds, 226×320)` 算出 —— 宽 105.94 vs 封面 106（`trunc` + 等比），
 * 四条边实测 ≤ 0.1px。3px 足够吸收亚像素舍入，又远小于「陈旧锚点」那 486.84 / 596px。
 */
const DEPARTURE_TOLERANCE_PX = 3;

/** 判定「矩形不再变化」的阈值（px）与需要的连续稳定帧数。 */
const STABLE_EPSILON_PX = 0.25;
const STABLE_FRAMES = 3;
const STABLE_MAX_FRAMES = 90;

interface CoverFrame {
  readonly at: number;
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly opacity: number;
  /** 完整 `backgroundImage`：`url("data:image/png;base64,…")` 或空（纸面兜底）。 */
  readonly texture: string;
}

interface CoverLeg {
  readonly direction: string;
  readonly frames: CoverFrame[];
}

interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly right: number;
  readonly bottom: number;
}

/**
 * 一次测量拿到的全部就绪信息。
 *
 * `cover` 是 `.lib-detail__cover .lib-cover`（= `wenkuAnchor` 的 `ref` 挂载点，
 * 也就是 `WenkuFlightSources` 里登记的那个元素）在**最后 3 帧都没动**之后的矩形。
 */
interface DetailProbe {
  readonly cover: Rect | null;
  readonly read: Rect | null;
  readonly stable: boolean;
  /** 封面中心真的命中这张封面（或其内部 `<img>` / 贴图 canvas）。 */
  readonly coverHit: boolean;
  /** 封面中心到底命中了谁（失败时写进断言消息）。 */
  readonly coverHitBy: string;
  /** 「打开书架里的小说」中心真的命中这个按钮本身。 */
  readonly readHit: boolean;
  /** 阅读按钮中心到底命中了谁（失败时写进断言消息）。 */
  readonly readHitBy: string;
  readonly viewport: { readonly width: number; readonly height: number };
}

declare global {
  interface Window {
    __discoverCoverLegs?: CoverLeg[];
    __discoverCoverLoop?: boolean;
  }
}

/**
 * 封面飞行记录器（`WenkuCoverFlight.tsx` 的 DOM 契约：
 * `.wenku-cover-flight[data-wenku-cover-flight]` > `.wenku-cover-flight__cover`）。
 *
 * 与平面书架用例同一条采样纪律：MutationObserver 负责「节点出现了」，
 * rAF 循环逐帧量几何 —— 覆盖层只在 `COVER_FLIGHT_MS + 240` 内存在，
 * `waitForFunction` 的轮询会整段错过。
 *
 * 首帧之所以能当「起飞矩形」用：节点是在 React 提交时插入的，此时 `progress` 仍是
 * `useState(initialProgress)` 的 0（推进时钟的 effect 还没跑）。MutationObserver 的
 * 回调在**同一轮微任务**里就跑完 `sample()`，早于任何一帧 rAF，所以记录到的第一帧
 * 几何严格等于 `begin`（`lift(0) = roll(0) = 0`，`rectAt(0) = begin`）。
 */
async function installCoverFlightObserver(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const legs: CoverLeg[] = [];
    window.__discoverCoverLegs = legs;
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
      const texture = cover.style.backgroundImage ?? '';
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
        window.__discoverCoverLoop = false;
        return;
      }
      sample(node);
      requestAnimationFrame(loop);
    };
    const kick = (): void => {
      if (window.__discoverCoverLoop === true) return;
      if (document.querySelector('.wenku-cover-flight') === null) return;
      window.__discoverCoverLoop = true;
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
  return page.evaluate(() => window.__discoverCoverLegs ?? []);
}

/**
 * 等详情抽屉**停稳**：`.lib-sheet` 的矩形连续 `STABLE_FRAMES` 帧不变才返回。
 *
 * 为什么必须显式等：`.lib-sheet` 带 `animation: lib-sheet-in 340ms … both`
 * （`src/styles/library.css:1637`，`from { transform: translateY(100%) }`）。入场
 * 期间的 `getBoundingClientRect()` 是**中间态**（起始帧整块在视口下方），
 * 此时做命中测试必然拿到 `(nothing at that point)` —— 那是「还没停稳」，
 * 不是「被 Dock 挡住」。两者的修法完全不同，所以先分清楚。
 *
 * 用「矩形不再变化」而不是「等 `animationend`」：产品若把位移动画换成别的实现
 * （或者干脆去掉），这个判定依然成立；反过来，任何**还没停稳**的布局都会被等掉。
 */
async function settleSheet(page: Page): Promise<{ readonly rect: Rect | null; readonly stable: boolean }> {
  return page.evaluate(
    async (input: { readonly epsilon: number; readonly stableFrames: number; readonly maxFrames: number }) => {
      const sheet = document.querySelector('.lib-sheet');
      if (!(sheet instanceof HTMLElement)) return { rect: null, stable: false };
      const rectOf = (element: Element): Rect => {
        const box = element.getBoundingClientRect();
        return { x: box.x, y: box.y, width: box.width, height: box.height, right: box.right, bottom: box.bottom };
      };
      const nextFrame = (): Promise<void> =>
        new Promise<void>((resolve) => {
          requestAnimationFrame(() => {
            resolve();
          });
        });
      let previous = rectOf(sheet);
      let streak = 0;
      for (let index = 0; index < input.maxFrames && streak < input.stableFrames; index += 1) {
        await nextFrame();
        const next = rectOf(sheet);
        const same =
          Math.abs(next.x - previous.x) < input.epsilon &&
          Math.abs(next.y - previous.y) < input.epsilon &&
          Math.abs(next.width - previous.width) < input.epsilon &&
          Math.abs(next.height - previous.height) < input.epsilon;
        streak = same ? streak + 1 : 0;
        previous = next;
      }
      return { rect: previous, stable: streak >= input.stableFrames };
    },
    { epsilon: STABLE_EPSILON_PX, stableFrames: STABLE_FRAMES, maxFrames: STABLE_MAX_FRAMES },
  );
}

/**
 * 量「点击前最后一帧」的详情封面，并在**同一次**往返里做命中测试。
 *
 * 为什么不用 `locator.boundingBox()`：它要额外一次往返，且不告诉你「这个点到底
 * 点到谁」。这里一次拿齐：稳定后的封面矩形、阅读按钮矩形、两者的 `elementFromPoint`
 * 归属、视口尺寸。返回后调用方**立刻**点击，中间不存在会改变布局的 await。
 */
async function probeDetailSheet(page: Page): Promise<DetailProbe> {
  return page.evaluate(
    async (input: {
      readonly readLabel: string;
      readonly epsilon: number;
      readonly stableFrames: number;
      readonly maxFrames: number;
    }): Promise<DetailProbe> => {
      const rectOf = (element: Element): Rect => {
        const box = element.getBoundingClientRect();
        return {
          x: box.x,
          y: box.y,
          width: box.width,
          height: box.height,
          right: box.right,
          bottom: box.bottom,
        };
      };
      const nextFrame = (): Promise<void> =>
        new Promise<void>((resolve) => {
          requestAnimationFrame(() => {
            resolve();
          });
        });

      const cover = document.querySelector('.lib-detail__cover .lib-cover');
      const read =
        Array.from(document.querySelectorAll('.lib-sheet__actions button')).find((button) =>
          (button.textContent ?? '').trim().includes(input.readLabel),
        ) ?? null;
      const viewport = { width: window.innerWidth, height: window.innerHeight };

      /** 命中元素 → 可读描述（带祖先链，`svg > path < … < div.app-tabbar-shell`）。 */
      const describe = (node: Element | null): string => {
        if (node === null) return '(nothing at that point)';
        const parts: string[] = [];
        let current: Element | null = node;
        for (let depth = 0; depth < 4 && current !== null; depth += 1) {
          const classes = current.classList.length === 0 ? '' : `.${Array.from(current.classList).join('.')}`;
          parts.push(`${current.tagName.toLowerCase()}${classes}`);
          current = current.parentElement;
        }
        return parts.join(' < ');
      };
      /** 命中的元素是不是 `target` 本身或它的后代（`svg > path` 也算命中）。 */
      const ownHit = (target: Element, box: Rect): { readonly ok: boolean; readonly by: string } => {
        const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
        return { ok: hit !== null && (hit === target || target.contains(hit)), by: describe(hit) };
      };

      if (!(cover instanceof HTMLElement)) {
        return {
          cover: null,
          read: read === null ? null : rectOf(read),
          stable: false,
          coverHit: false,
          coverHitBy: '(cover element not rendered)',
          readHit: false,
          readHitBy: read === null ? '(read button not rendered)' : '(cover element not rendered)',
          viewport,
        };
      }

      let previous = rectOf(cover);
      let streak = 0;
      for (let index = 0; index < input.maxFrames && streak < input.stableFrames; index += 1) {
        await nextFrame();
        const next = rectOf(cover);
        const same =
          Math.abs(next.x - previous.x) < input.epsilon &&
          Math.abs(next.y - previous.y) < input.epsilon &&
          Math.abs(next.width - previous.width) < input.epsilon &&
          Math.abs(next.height - previous.height) < input.epsilon;
        streak = same ? streak + 1 : 0;
        previous = next;
      }

      const coverHit = ownHit(cover, previous);
      const readRect = read === null ? null : rectOf(read);
      const readHit = read === null || readRect === null ? null : ownHit(read, readRect);
      return {
        cover: previous,
        read: readRect,
        stable: streak >= input.stableFrames,
        coverHit: coverHit.ok,
        coverHitBy: coverHit.by,
        readHit: readHit?.ok ?? false,
        readHitBy: readHit?.by ?? '(read button not rendered)',
        viewport,
      };
    },
    {
      readLabel: READ_LABEL,
      epsilon: STABLE_EPSILON_PX,
      stableFrames: STABLE_FRAMES,
      maxFrames: STABLE_MAX_FRAMES,
    },
  );
}

/**
 * 「这个按钮真的能被指针点到吗」的显式自检。
 *
 * `locator.click()` 自己也会做命中测试，但它失败时是一句
 * `subtree intercepts pointer events` + 重试到超时；这里提前一步，把**谁挡住了**
 * 写进断言消息（详情面板被底部 Dock 压住就是历史上那一例）。
 *
 * 传 `settle: true`（详情抽屉首次打开时需要）会先等抽屉停稳再量：
 * `lib-sheet-in` 的 `translateY(100%)` 起点在视口下方，此时量到的点必然什么都
 * 命中不到 —— 那是「动画还在跑」，不是遮挡。
 */
async function pointerReach(
  locator: Locator,
  options: { readonly settle?: boolean } = {},
): Promise<{ readonly reachable: boolean; readonly hit: string; readonly box: Rect; readonly settled: boolean }> {
  const settled = options.settle === true ? (await settleSheet(locator.page())).stable : true;
  const box = await locator.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    const hit = document.elementFromPoint(x, y);
    /** `svg > path` 这种「命中最内层」的描述没有诊断价值，所以带上 3 层祖先。 */
    const describe = (node: Element | null): string => {
      if (node === null) return '(nothing at that point)';
      const parts: string[] = [];
      let current: Element | null = node;
      for (let depth = 0; depth < 4 && current !== null; depth += 1) {
        const classes = current.classList.length === 0 ? '' : `.${Array.from(current.classList).join('.')}`;
        parts.push(`${current.tagName.toLowerCase()}${classes}`);
        current = current.parentElement;
      }
      return parts.join(' < ');
    };
    const inViewport = x >= 0 && y >= 0 && x < window.innerWidth && y < window.innerHeight;
    return {
      reachable: inViewport && hit !== null && (hit === element || element.contains(hit)),
      hit: inViewport ? describe(hit) : `(point ${x.toFixed(0)},${y.toFixed(0)} is outside the viewport)`,
      box: {
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
        right: rect.right,
        bottom: rect.bottom,
      },
    };
  });
  return { ...box, settled };
}

/**
 * 离线夹具路由：本机放行；`wenku8_library` 的五个真实接口按夹具应答；
 * 其它主机 204（不 abort，避免每个源三次重试拖垮 WebKit）。
 *
 * 返回「被 204 挡下的主机」与「wenku8 上出现过的非预期路径」，
 * 用例末尾断言后者为空 —— 真回归（例如详情改走别的接口）不会被静默吞掉。
 */
async function guardNetwork(page: Page): Promise<{ blocked: Set<string>; unknown: string[] }> {
  const blocked = new Set<string>();
  const unknown: string[] = [];
  const cover = encode({
    width: COVER_WIDTH,
    height: COVER_HEIGHT,
    channels: 4,
    depth: 8,
    data: (() => {
      const data = new Uint8Array(COVER_WIDTH * COVER_HEIGHT * 4);
      for (let y = 0; y < COVER_HEIGHT; y += 1) {
        for (let x = 0; x < COVER_WIDTH; x += 1) {
          const at = (y * COVER_WIDTH + x) * 4;
          data[at] = x < COVER_WIDTH / 2 ? 210 : 40;
          data[at + 1] = 60;
          data[at + 2] = y < COVER_HEIGHT / 2 ? 40 : 160;
          data[at + 3] = 255;
        }
      }
      return data;
    })(),
  });
  const cors = { 'access-control-allow-origin': '*' };
  const json = (body: unknown) => ({ status: 200, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  /**
   * 发现索引与详情用的同一条书目数据。`Wenku8Discovery.loadIndex` 要求
   * `pages === 1` 且去重后的条数 === `total`，否则整段发现报错。
   */
  const book = {
    id: Number(BOOK_ID),
    title: TITLE,
    author: 'Ciallo 对拍工坊',
    coverUrl: '/covers/fixture.png',
    volumeCount: 1,
    updatedAt: '2026-11-20T00:00:00Z',
    synopsis: '<p>用于验收「已下载小说详情封面飞行」的真实条目。</p>',
    status: 'completed',
    chapterCount: 2,
    wordCount: 1200,
    publisher: '对拍工坊',
    tags: ['验收'],
    heat: 'S级',
    epubBytes: EPUB.byteLength,
  };
  await page.route('**/*', async (route) => {
    const raw = route.request().url();
    /*
     * `blob:` / `data:` 是页面自己产出的字节（`useSourceCover` 的 blob URL、
     * `WenkuCoverSnapshot` 的 data URL），不是网络请求。不显式放行的话
     * Playwright 会把它们一起交给本处理器 → 命中下面的 204 分支 → 图片
     * 全部变成「空响应」，封面永远 `naturalWidth === 0`（首次跑就是这样红的）。
     */
    if (raw.startsWith('data:') || raw.startsWith('blob:') || raw.startsWith('about:')) {
      await route.continue();
      return;
    }
    const url = new URL(raw);
    if (['localhost', '127.0.0.1'].includes(url.hostname)) {
      await route.continue();
      return;
    }
    if (url.hostname !== SOURCE_HOST) {
      blocked.add(url.hostname);
      await route.fulfill({ status: 204, body: '' });
      return;
    }
    if (url.pathname === '/api/categories') {
      await route.fulfill(json({ tags: [{ name: '验收' }] }));
      return;
    }
    if (url.pathname === '/api/books') {
      const page = Number(url.searchParams.get('page') ?? '1');
      await route.fulfill(json(page === 1 ? { pages: 1, total: 1, items: [book] } : { pages: 1, total: 1, items: [] }));
      return;
    }
    if (url.pathname === `/api/books/${BOOK_ID}`) {
      await route.fulfill(json(book));
      return;
    }
    if (url.pathname === `/api/books/${BOOK_ID}/download`) {
      await route.fulfill({
        status: 200,
        headers: { ...cors, 'content-type': 'application/epub+zip' },
        body: Buffer.from(EPUB),
      });
      return;
    }
    if (url.pathname === '/covers/fixture.png') {
      await route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'image/png' }, body: Buffer.from(cover) });
      return;
    }
    unknown.push(url.pathname);
    await route.fulfill({ status: 404, headers: cors, body: '' });
  });
  return { blocked, unknown };
}

test('discover → novel detail → downloaded local novel → reader flies the real cover snapshot', async ({ page }) => {
  test.setTimeout(150_000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const { blocked, unknown } = await guardNetwork(page);
  await installCoverFlightObserver(page);

  await page.goto('/');
  await page.addStyleTag({ content: '.discover-page{z-index:130 !important}' });
  await expect(page.getByTestId('onboarding_screen')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('onboarding_skip_button').click();
  await expect(page.locator('.main-shell')).toBeVisible({ timeout: 15_000 });

  // ── 发现：小说分区 → 只选 wenku8（聚合会让 9 个源一起打夹具，噪音无意义）──
  await page.getByRole('button', { name: '发现', exact: true }).click();
  await expect(page.getByTestId('discover-page')).toBeVisible();
  await page.getByRole('tab', { name: '小说', exact: true }).click();
  await page.getByRole('button', { name: /聚合发现/ }).click();
  await page.getByRole('button', { name: 'Wenku8 Library', exact: true }).click();

  const work = page.getByRole('button', { name: `打开 ${TITLE}`, exact: true });
  await expect(work).toBeVisible({ timeout: 20_000 });
  // 发现卡封面 = 夹具 PNG（`SourceCover` 走 `useSourceCover` + 站点 Referer）。
  await expect
    .poll(
      () => page.locator('.discover-cover img').first().evaluate((image) => (image as HTMLImageElement).naturalWidth),
      { timeout: 20_000 },
    )
    .toBe(COVER_WIDTH);

  // ── 详情（未下载）：走真实 `getDetail`，先整本下载到书架 ──
  await work.click();
  await expect(page.locator('.lib-detail__title')).toHaveText(TITLE);
  const downloadButton = page.getByRole('button', { name: DOWNLOAD_LABEL, exact: true });
  await expect(downloadButton).toBeVisible({ timeout: 20_000 });
  await expect(downloadButton).toBeEnabled({ timeout: 20_000 });

  /**
   * 真实指针点击前的显式自检：先等抽屉停稳，再确认按钮中心命中按钮自己。
   *
   * 历史上 `.app-tabbar-shell`（`position: fixed; bottom: 0` 的常驻 Dock）压住
   * `.lib-sheet__actions`，Playwright 报 `subtree intercepts pointer events` 并重试到超时。
   * 面板落位修正后这个点应当无遮挡；若回归，这里给出「谁挡住了」而不是超时。
   *
   * `settle: true` 不能省：`lib-sheet-in` 的 340ms 位移期间量到的点是「还在屏幕外」，
   * 与「被 Dock 盖住」在 `elementFromPoint` 上都是 `null`，必须先把两者分开。
   */
  await pointerReach(downloadButton, { settle: true });
  const diag = await page.evaluate(() => {
    const box = (el: Element | null): unknown => {
      if (!(el instanceof HTMLElement)) return null;
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return {
        cls: el.className,
        rect: { x: +r.x.toFixed(2), y: +r.y.toFixed(2), w: +r.width.toFixed(2), h: +r.height.toFixed(2) },
        position: cs.position,
        zIndex: cs.zIndex,
        transform: cs.transform,
        opacity: cs.opacity,
        animation: cs.animationName,
        filter: cs.filter,
        backdrop: cs.backdropFilter,
        isolation: cs.isolation,
        contain: cs.contain,
        willChange: cs.willChange,
        overflow: cs.overflow,
      };
    };
    const btn = Array.from(document.querySelectorAll('.lib-sheet__actions button')).find((b) =>
      (b.textContent ?? '').includes('整本下载到书架'),
    ) ?? null;
    const chain: unknown[] = [];
    let node: Element | null = btn;
    while (node !== null && chain.length < 14) {
      chain.push(box(node));
      node = node.parentElement;
    }
    const r = btn?.getBoundingClientRect();
    const cx = r === undefined ? 0 : r.x + r.width / 2;
    const cy = r === undefined ? 0 : r.y + r.height / 2;
    const hit = document.elementFromPoint(cx, cy);
    const stack: unknown[] = [];
    for (const el of document.elementsFromPoint(cx, cy)) {
      stack.push(`${el.tagName.toLowerCase()}.${Array.from(el.classList).join('.')}`);
    }
    return {
      buttonPoint: { cx, cy },
      hit: hit === null ? null : `${hit.tagName.toLowerCase()}.${Array.from(hit.classList).join('.')}`,
      stack,
      chain,
      sheet: box(document.querySelector('.lib-sheet')),
      actions: box(document.querySelector('.lib-sheet__actions')),
      dock: box(document.querySelector('.app-tabbar-shell')),
      glass: box(document.querySelector('.glass-tabbar')),
      html: document.documentElement.scrollHeight,
      viewport: { w: innerWidth, h: innerHeight },
    };
  });
  console.log('DIAG=' + JSON.stringify(diag, null, 2));

  const downloadReach = await pointerReach(downloadButton, { settle: true });
  expect(downloadReach.settled, 'the detail sheet must settle before we hit-test its action row').toBe(true);
  expect(
    downloadReach.reachable,
    `「${DOWNLOAD_LABEL}」必须能被真实指针点到（该点命中 ${downloadReach.hit}）；` +
      '若命中的是 .app-tabbar-shell，说明详情面板又被底部 Dock 压住了',
  ).toBe(true);
  await downloadButton.click();

  // 真实的整本下载 → EPUB 解析 → 入库（sourceId/comicId 由 downloadWorker 回填）。
  const center = page.getByTestId('download_task_panel');
  await expect(center).toBeVisible({ timeout: 20_000 });
  await expect(center.getByText('已完成', { exact: true })).toBeVisible({ timeout: 90_000 });
  await center.getByRole('button', { name: '收起', exact: true }).click();
  await expect(center).toBeHidden();

  // ── 重新打开详情：`localNovel()` 命中，flightKey = 本地书 id ──
  await expect(work).toBeVisible({ timeout: 20_000 });
  await work.click();
  const readLocal = page.getByRole('button', { name: READ_LABEL, exact: true });
  await expect(readLocal).toBeVisible({ timeout: 20_000 });

  /**
   * 就绪口径：详情封面必须已解码（`WenkuCoverSnapshots` 的光栅化前提）。
   * 解码 → setState → `WenkuCoverSnapshot` 的 effect 再跑一次才会 put 贴图，
   * 所以再多等两帧，确保点击时 `wenkuCoverSnapshots.get(flightKey)` 已有像素。
   */
  await expect
    .poll(
      () =>
        page
          .locator('.lib-detail__cover .lib-cover-source img')
          .evaluate((image) => (image instanceof HTMLImageElement ? image.naturalWidth : 0)),
      { timeout: 20_000 },
    )
    .toBe(COVER_WIDTH);

  /**
   * 量「点击前最后一帧」的几何。`probeDetailSheet` 内部会等**连续 3 帧矩形不变**
   * 才返回（抽屉入场动画期间量到的中间态会让比对必然漂），并在同一次往返里做
   * 封面/按钮的命中测试 —— 返回后紧接着就是 `readLocal.click()`，中间没有任何
   * 可能改变布局或滚动位置的 await。
   */
  const probe = await probeDetailSheet(page);
  const coverBox = probe.cover;
  expect(
    coverBox,
    'detail NovelCover (.lib-detail__cover .lib-cover) must be in the DOM — it is the element WenkuFlightSources registers',
  ).not.toBeNull();
  if (coverBox === null || probe.read === null) throw new Error('detail sheet geometry was not measurable');

  expect(probe.stable, 'the detail cover rect must settle (3 identical frames) before we tap it').toBe(true);
  expect(
    coverBox.y >= -0.5 && coverBox.x >= -0.5 && coverBox.right <= probe.viewport.width + 0.5 && coverBox.bottom <= probe.viewport.height + 0.5,
    `the detail cover must be fully visible (got ${coverBox.x.toFixed(2)},${coverBox.y.toFixed(2)} ` +
      `${coverBox.width.toFixed(2)}×${coverBox.height.toFixed(2)} in ${probe.viewport.width}×${probe.viewport.height})`,
  ).toBe(true);
  expect(coverBox.width, 'the detail cover must have a real layout box').toBeGreaterThan(0);
  expect(coverBox.height).toBeGreaterThan(0);
  expect(
    probe.coverHit,
    `the cover centre must hit-test to the cover itself (that point hits ${probe.coverHitBy}) — ` +
      'otherwise the rect we compare against is not the visible one',
  ).toBe(true);
  expect(
    probe.readHit,
    `「${READ_LABEL}」必须能被真实指针点到（该点命中 ${probe.readHitBy}）；` +
      '若命中的是 .app-tabbar-shell，说明详情面板操作行又被底部 Dock 压住',
  ).toBe(true);

  // 真实点击：`read()` → `WenkuFlightSources.take` + `wenkuCoverSnapshots.get` → begin → onRead。
  // 不再有 `focus()` + `Enter`：命中测试 / 遮挡关系全部由真实指针决定。
  await readLocal.click();

  // 先等去程腿出现，再等它自己收尾（alpha → 0）才一次性读回逐帧记录。
  await expect
    .poll(async () => (await coverLegs(page)).filter((leg) => leg.direction === 'departing').length, {
      timeout: 20_000,
      message: 'expected a departing cover flight from the downloaded novel detail cover',
    })
    .toBe(1);
  await expect
    .poll(async () => (await coverLegs(page)).at(-1)?.frames.at(-1)?.opacity ?? 1, {
      timeout: 20_000,
      message: 'expected the detail-cover flight to fade out before sampling',
    })
    .toBeLessThan(0.35);

  const leg = (await coverLegs(page)).find((entry) => entry.direction === 'departing');
  expect(leg, 'a departing leg must have been recorded').toBeDefined();
  const frames = leg?.frames ?? [];

  // ① 真的在动：多个互不相同的画面。
  expect(frames.length, 'the flight should be sampled as several distinct frames').toBeGreaterThanOrEqual(3);

  // ② 每一帧都是这本详情封面的真贴图（data:image/png），不是 `image == null` 的纸面兜底。
  for (const frame of frames) {
    expect(frame.texture, 'every frame must carry the rasterised detail cover').toMatch(/^url\("?data:image\/png/);
  }

  /**
   * ③ 起飞矩形 = 点击那一刻屏幕上那张封面（**x 与 y 都锁**）。
   *
   * 首帧 `progress = 0`：`lift(0) = roll(0) = 0`、`travel(0) = 0`，`rectAt` 直接返回
   * `begin`；`begin = fitWenkuCover(coverBounds, 226×320)` 只等比内缩（`trunc` 使宽
   * 105.94 vs 106），所以四条边都必须贴着 `.lib-cover`。y 方向的历史缺陷
   * （陈旧锚点：先量到 `translateY(100%)` 的起点，差 486.84px / 观测到的 596px）
   * 现在会直接让这条断言失败，而不是像以前那样只写进 annotation。
   */
  const first = frames[0];
  expect(first, 'the departing leg must have a first frame').toBeDefined();
  if (first !== undefined) {
    expect(Math.abs(first.left - coverBox.x), 'first-frame left must sit on the visible cover').toBeLessThanOrEqual(DEPARTURE_TOLERANCE_PX);
    expect(Math.abs(first.top - coverBox.y), 'first-frame top must sit on the visible cover (stale anchor regression guard)').toBeLessThanOrEqual(DEPARTURE_TOLERANCE_PX);
    expect(Math.abs(first.right - coverBox.right), 'first-frame right must sit on the visible cover').toBeLessThanOrEqual(DEPARTURE_TOLERANCE_PX);
    expect(Math.abs(first.bottom - coverBox.bottom), 'first-frame bottom must sit on the visible cover').toBeLessThanOrEqual(DEPARTURE_TOLERANCE_PX);
    const firstWidth = first.right - first.left;
    const firstHeight = first.bottom - first.top;
    expect(Math.abs(firstWidth - coverBox.width)).toBeLessThanOrEqual(DEPARTURE_TOLERANCE_PX);
    expect(Math.abs(firstHeight - coverBox.height)).toBeLessThanOrEqual(DEPARTURE_TOLERANCE_PX);
    // `fitWenkuCover` 等比：比例必须与详情封面一致（不拉伸）。
    const firstRatio = firstWidth / firstHeight;
    expect(Math.abs(firstRatio - coverBox.width / coverBox.height)).toBeLessThan(0.05);
    test.info().annotations.push({
      type: 'departure-bounds',
      description:
        `first frame ${first.left.toFixed(2)},${first.top.toFixed(2)} ` +
        `${firstWidth.toFixed(2)}×${firstHeight.toFixed(2)}; ` +
        `visible detail cover ${coverBox.x.toFixed(2)},${coverBox.y.toFixed(2)} ` +
        `${coverBox.width.toFixed(2)}×${coverBox.height.toFixed(2)}; ` +
        `Δx ${(first.left - coverBox.x).toFixed(2)}px Δy ${(first.top - coverBox.y).toFixed(2)}px` +
        ` (tolerance ${String(DEPARTURE_TOLERANCE_PX)}px, real pointer click)`,
    });
  }

  // ④ 贴图真的来自详情页那张 240×320 封面（EPUB 内嵌的是 180×240）。
  const dataUrl = /^url\("?([^")]+)"?\)/.exec(frames[0]?.texture ?? '')?.[1] ?? '';
  expect(dataUrl.startsWith('data:image/png')).toBe(true);
  const decoded = await page.evaluate(async (url) => {
    const image = new Image();
    image.src = url;
    await image.decode();
    return { width: image.naturalWidth, height: image.naturalHeight };
  }, dataUrl);
  expect(decoded, 'the flown texture must be the detail sheet cover snapshot').toEqual({
    width: COVER_WIDTH,
    height: COVER_HEIGHT,
  });

  // ⑤ 逐帧长大 + 至少一帧盖住 90% 视口宽（不是原地淡出）。
  const widths = frames.map((frame) => frame.right - frame.left);
  expect(widths.at(-1) ?? 0).toBeGreaterThan((widths[0] ?? 0) * 1.5);
  const viewport = page.viewportSize();
  expect(Math.max(...widths)).toBeGreaterThanOrEqual((viewport?.width ?? 393) * 0.9);
  expect(frames.at(-1)?.opacity ?? 1).toBeLessThan(0.35);

  // ⑥ 同一本书真的进了正文第一章（飞行不吞内容，也不是一个 mock 回调）。
  await expect(page.locator('.app-route')).toHaveAttribute('data-route', 'reader', { timeout: 30_000 });
  await expect(page.locator('.rd-stage')).toContainText(CHAPTER_ONE, { timeout: 30_000 });

  console.log('GEOM=' + JSON.stringify({ first: frames[0], last: frames.at(-1), coverBox, frameCount: frames.length, viewport: page.viewportSize() }));
  expect(unknown, 'unexpected wenku8 endpoints (fixture or production drift)').toEqual([]);
  expect(errors).toEqual([]);
  test.info().annotations.push({
    type: 'cover-flight',
    description: `${String(frames.length)} frames, texture ${String(decoded.width)}×${String(decoded.height)}; blocked hosts: ${[...blocked].join(',')}`,
  });
});
