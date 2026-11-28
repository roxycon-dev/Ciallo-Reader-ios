/**
 * `capture-screens-8-13.mjs` —— §三 第 8–13 屏的**同会话**截图。
 *
 * 为什么不能沿用 `seed-library.mjs` + `capture-reader.mjs` 两步：
 * 两个脚本各自 `webkit.launch()` / `browser.close()`，而 iOS 侧的书库落在
 * 每个 context 自己的存储里（Capacitor SQLite 的 web 替身走 IndexedDB）——
 * 第二个进程新开 context 就是空库，`capture-reader.mjs` 于是直接 `MISS 书库为空` 退出。
 * （上一轮 `ios-reader-text.png` 里其实是书库空态，就是这么来的。）
 *
 * 因此本脚本在**同一个 context** 里：先按生产路径导入样书（`pickFiles` 那层平台原语
 * 之外的代码全是生产的），再逐屏截 8–13：
 *
 *   8  `reader`            阅读器正文（chrome 隐藏）
 *   9  `reader-listening`  听书面板
 *  10  `reader-dictionary` 词典
 *  11  `reader-selection`  选段
 *  12  `comic-reader`      漫画阅读器
 *  13  `god`              神回 + 尾屏
 *
 * 用法：node scripts/capture-screens-8-13.mjs [baseUrl]
 *
 * 每屏都记 `.tmp/capture-screens-8-13.json`：命中/未命中的入口、可见按钮名、错误。
 * **没截到就写 `missing`，不静默跳过** —— 这是 UI_PARITY 目录的验收口径。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdirSync, writeFileSync } from 'node:fs';
import { webkit, devices } from '@playwright/test';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const baseUrl = process.argv[2] ?? 'http://127.0.0.1:4180/';
const outDir = path.join(root, 'docs', 'UI_PARITY');
mkdirSync(outDir, { recursive: true });

const EXTERNAL = /Access-Control|HTTP2 framing|access control checks|Failed to load resource|User-Agent is not allowed|receiving data from the peer|vomicmh|bilimanga|iqtao|pufeimh|sxchex|alipaypay|s3file|mangadex|wikipedia|anilist/i;

const SEED = [
  path.resolve(root, '..', '.tmp', 'books', 'alice.epub'),
  path.resolve(root, '..', '.tmp', 'books', 'Ciallo Listening Demo.txt'),
  // 漫画样书：3 页真实漫画图打成的 CBZ（`scripts/` 里没有现成的漫画夹具）
  path.resolve(root, '..', '.tmp', 'books', 'Ciallo Comic Demo.cbz'),
  // Android 模拟器上那本漫画的原文件（`adb pull /sdcard/Download/…`）——
  // 让 `12-comic` 的页面区也能对拍（上一轮两侧是不同漫画，Δ 无意义）。
  path.resolve(root, '..', '.tmp', 'books', 'Pepper and Carrot - Potion of Flight.cbz'),
].filter((p) => fs.existsSync(p));
if (SEED.length === 0) {
  console.error('MISS 样书不存在，先准备 .tmp/books/{alice.epub, Ciallo Listening Demo.txt}');
  process.exit(1);
}

const payloads = SEED.map((p) => ({
  name: path.basename(p),
  type: p.endsWith('.epub') ? 'application/epub+zip' : p.endsWith('.cbz') ? 'application/zip' : 'text/plain',
  base64: fs.readFileSync(p).toString('base64'),
}));

const results = [];
const errors = [];

const browser = await webkit.launch();
const context = await browser.newContext({ ...devices['iPhone 14 Pro'] });
const page = await context.newPage();
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
page.on('console', (m) => {
  if (m.type() === 'error' && !EXTERNAL.test(m.text())) errors.push(`console.error: ${m.text()}`);
});

/** 让 `pickFiles()` 造的隐藏 input 可被注入（WebKit 不对 display:none 的 input 派发 filechooser）。 */
await page.addInitScript(() => {
  const originalClick = HTMLInputElement.prototype.click;
  HTMLInputElement.prototype.click = function patchedClick(...args) {
    if (this.type === 'file') window.__lastFileInput = this;
    return originalClick.apply(this, args);
  };
});

async function shot(name) {
  const file = path.join(outDir, `ios-${name}.png`);
  await page.screenshot({ path: file });
  results.push({ name, file: path.relative(root, file) });
  console.log(`  shot ${name}`);
}

async function tryClick(candidates, { timeout = 1200 } = {}) {
  for (const candidate of candidates) {
    const locator =
      typeof candidate === 'string' ? page.getByRole('button', { name: candidate }) : candidate;
    try {
      if ((await locator.count()) === 0) continue;
      await locator.first().click({ timeout });
      return true;
    } catch {
      // 换下一个候选
    }
  }
  return false;
}

/* ────────────────────────── 0. 启动 + 跳过 onboarding ────────────────────────── */

await page.goto(baseUrl, { waitUntil: 'networkidle', timeout: 60_000 });
await page.waitForTimeout(3200);

const skip = page.getByRole('button', { name: '跳过' });
if ((await skip.count()) > 0) {
  await skip.first().click();
  await page.waitForTimeout(2400);
}

/* ────────────────────────── 1. 按生产路径导入样书 ────────────────────────── */

async function importOnce() {
  await page.evaluate(() => {
    window.__lastFileInput = null;
  });
  const emptyImport = page.locator('.hp-empty__import');
  const chipImport = page.getByRole('button', { name: '导入新书' });
  if ((await emptyImport.count()) > 0) await emptyImport.first().click();
  else if ((await chipImport.count()) > 0) await chipImport.first().click();
  else throw new Error('未找到导入入口');

  for (let i = 0; i < 60; i += 1) {
    if (await page.evaluate(() => window.__lastFileInput !== null)) break;
    await page.waitForTimeout(100);
  }
  const injected = await page.evaluate(async (files) => {
    const input = window.__lastFileInput;
    if (!input) return { ok: false, error: 'input 未创建' };
    const transfer = new DataTransfer();
    for (const file of files) {
      const binary = atob(file.base64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
      transfer.items.add(new File([bytes], file.name, { type: file.type }));
    }
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return { ok: true, count: transfer.files.length };
  }, payloads);
  if (!injected.ok) throw new Error(injected.error);
  await page.waitForTimeout(4500);
  /*
   * 导入后**核实书库真的落库**：`injected.count` 只说明 DataTransfer 里装了几个 File，
   * 不代表解析成功（新增的第 4 本漫画曾经让整批导入静默失败，后续 5 屏全部报
   * 「未进入阅读器 / 未找到听书入口 / 书库为空」，而 `count: 4` 一直显示「成功」）。
   */
  const library = await page.evaluate(async () => {
    const mod = await import('/src/ui/state/appStore.ts');
    const store = mod.useAppStore;
    if (!store.getState().libraryReady) await store.getState().loadLibrary();
    const books = store.getState().books ?? [];
    return books.map((b) => ({ title: b.title, type: b.contentType, chapters: b.totalChapters }));
  });
  if (library.length === 0) {
    throw new Error('导入后书库仍为空（解析失败，不是 DataTransfer 的问题）');
  }
  return { ...injected, library };
}

const injected = await importOnce();
{
  const file = path.join(outDir, 'ios-home-seeded.png');
  await page.screenshot({ path: file });
  results.push({ name: 'home-seeded', file: path.relative(root, file), injected });
}

/* ────────────────────────── 2. 屏 8：阅读器正文 ────────────────────────── */

/** 当前页所有可见按钮 / role=button 的名字（定位失败时用来诊断）。 */
async function visibleButtons() {
  return page.evaluate(() => {
    const out = [];
    for (const el of document.querySelectorAll('button, [role="button"], a[href]')) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      const label = (el.getAttribute('aria-label') ?? el.textContent ?? '').trim();
      if (label !== '') out.push(label.slice(0, 28));
    }
    return [...new Set(out)];
  });
}


/**
 * 进阅读器：优先「继续阅读」，其次点第一本书。
 *
 * ⚠️ 顺序与选择器都要稳：seed 三本（epub/txt/cbz）后书架高度变化，
 * 曾经因为只试 `.hp-btn-continue` 而整体 miss。这里先按可访问名、再按 class、
 * 最后按书卡兜底，并且每步都确认真的进了阅读器（正文容器出现）才返回。
 */
async function enterReader(wantComic = false) {
  // 小说阅读器与漫画阅读器的正文容器不同，必须区分 —— 否则「进阅读器」成功了，
  // 但截到的是漫画页（第 12 屏），而不是第 8 屏的小说正文。
  // 小说阅读器的正文容器：`ReaderPage` 用 `rd-*` 前缀（rd-content / rd-paragraph 等）
  // 小说阅读器：`rd-page` / `rd-body`（ReaderPage.tsx L1381 / L1450）
  // 小说阅读器的顶/底栏按钮（`ReaderPage` L1948/L1976/L2039 等）：
  const novelMark = '.rd-page, .rd-body, .rd-text';
  // 漫画阅读器：`ComicReaderPage` 用 `comic-*` 前缀，且顶栏有「单页 · 右→左」
  // 漫画阅读器：`comic-pager-host`（ComicReaderPage.tsx L2668）
  const comicMark = '.comic-pager-host, .comic-pager-scroll';
  const mark = wantComic ? comicMark : novelMark;
  /**
   * 「继续阅读」指向**最近阅读**的那本 —— seed 后它往往是刚导入的漫画，所以
   * 想进小说阅读器不能靠它。先按书名点具体卡片，再退回「继续阅读」。
   */
  const novelTitles = ['Ciallo Listening Demo', 'Alice', 'alice'];
  const attempts = wantComic
    ? [
        () => page.locator('.hp-book-card').filter({ hasText: 'Pepper and Carrot' }).first(),
        () => page.getByRole('button', { name: '继续阅读' }),
        () => page.locator('.hp-btn-continue'),
      ]
    : [
        ...novelTitles.map((t) => () => page.locator('.hp-book-card').filter({ hasText: t }).first()),
        () => page.locator('.hp-btn-continue'),
        () => page.getByRole('button', { name: '继续阅读' }),
        () => page.locator('.hp-book-card').first(),
      ];
  for (const make of attempts) {
    const locator = make();
    if ((await locator.count()) === 0) continue;
    try {
      await locator.first().click({ timeout: 2500 });
    } catch {
      continue;
    }
    await page.waitForTimeout(3800);
    if ((await page.locator(mark).count()) > 0) return true;
    // 类名不一定命中（CSS 模块化 / 版本差异），再用**真实的工具栏按钮名**兜底判定：
    // 小说阅读器一定有「目录」+「听书」+「阅读设置」三件套。
    const names = await visibleButtons();
    const isNovel = names.includes('目录') && (names.includes('听书') || names.includes('阅读设置'));
    const isComic = names.some((n) => n.startsWith('单页') || n.includes('右→左')) ||
      names.some((n) => /^\d+ \/ \d+$/.test(n));
    if (wantComic ? isComic : isNovel) return true;
    // 进错了（例如点到了漫画）就退回书架重试下一个候选
    await page.keyboard.press('Escape').catch(() => {});
    await page.waitForTimeout(900);
  }
  return false;
}

/**
 * 直接经 store 进入小说阅读器。
 *
 * 点击路径在 seed 三本之后极不稳定（书架高度、最近阅读指向、卡片文案都变），
 * 而 `useAppStore` 是导航的唯一入口（`setRoute` 是 App 的唯一导航点）——
 * 从它 `setCurrentBookId` + `setRoute('reader')` 走的正是生产代码路径，
 * 只是省掉「手指点哪张卡」这一步。漫画同理走 `comicReader`。
 */
async function openReaderViaStore(kind) {
  const found = await page.evaluate(async (wanted) => {
    // 生产 bundle 里 store 没有挂到 window；用 vite 的 dev 模块图取同一个实例。
    // 这一步只拿**导航能力**，书库数据与后续渲染全部走生产代码。
    const mod = await import('/src/ui/state/appStore.ts');
    const store = mod.useAppStore;
    if (!store) return { ok: false, error: 'useAppStore 未导出' };
    // dev origin 与生产 origin 各有自己的 IndexedDB；先确保库已加载（幂等）
    if (!store.getState().libraryReady) await store.getState().loadLibrary();
    const state = store.getState();
    const books = state.books ?? state.libraryBooks ?? [];
    // `contentType` 在库里可能是 'COMIC' / 'comic' / null，还可能是漫画导入留下的
    // `filePath` 目录形态 —— 三个判据都要看，否则会把漫画当小说塞进文字阅读器。
    const isComic = (b) => {
      const type = String(b.contentType ?? '').toUpperCase();
      if (type === 'COMIC') return true;
      const path = String(b.filePath ?? '');
      return /\/comics_[0-9a-f-]+\//i.test(path) || /\.cbz$/i.test(path) || /\.pdf$/i.test(path);
    };
    // 小说必须**明确**不是漫画，且有待读章节（`totalChapters > 0` 或本地有正文）
    const novels = books.filter((b) => !isComic(b) && (Number(b.totalChapters ?? 0) > 0 || String(b.contentType ?? '').toUpperCase() !== 'COMIC'));
    const comics = books.filter(isComic);
    // 书名兜底：seed 的三本名字固定，`contentType`/`totalChapters` 在导入后可能还没落库，
    // 此时按标题挑最稳（这也是唯一能区分「漫画 demo」与「文字 demo」的可靠信号）。
    /**
     * 小说侧书名可用 `CAPTURE_BOOK` 环境变量覆盖。
     *
     * 听书面板的**段数**由章节正文长度决定（spokenParagraphs 按句切）：
     * Android 装 Alice 时是 26 段，装 Ciallo Listening Demo 时是 18 段。
     * 只有两侧装同一本书同一章，「面板高度」才是可对拍的量 —— 否则量到的是
     * 「这两本书谁更长」，不是渲染差异。
     */
    /**
     * 漫画侧默认取 **Android 模拟器上同一本**（`Pepper and Carrot - Potion of Flight`）。
     * 上一轮两侧是不同漫画（Android 的 Pepper and Carrot vs iOS 的 `Ciallo Comic Demo.cbz`
     * 三格测试图），页面区 Δ 读的是「两张不同的画」，无论多少都没意义。
     * `CAPTURE_COMIC` 环境变量可覆盖。
     */
    const preferred = wanted === 'comic'
      ? (globalThis.process?.env?.CAPTURE_COMIC ?? 'Pepper and Carrot - Potion of Flight')
      : (globalThis.process?.env?.CAPTURE_BOOK ?? 'Ciallo Listening Demo');
    const byTitle = books.find((b) => String(b.title ?? '') === preferred);
    const pick = byTitle ?? (wanted === 'comic' ? comics[0] : novels[0]);
    if (!pick) return { ok: false, error: `没有${wanted === 'comic' ? '漫画' : '小说'}书`, count: books.length, kinds: books.map((b) => [b.title, b.contentType, b.filePath]) };
    state.setCurrentBookId(pick.id);
    store.getState().setRoute(wanted === 'comic' ? 'comicReader' : 'reader');
    return { ok: true, title: pick.title, id: pick.id };
  }, kind);
  if (found.ok) {
    await page.waitForTimeout(4200);
    return true;
  }
  console.log(`  store 导航失败(${kind}):`, JSON.stringify(found));
  return false;
}

const opened = (await openReaderViaStore('novel')) || (await enterReader(false));

const readerPresent = (await page.locator('[class*="rd-"], .reader-surface, [data-reader]').count()) > 0;
if (readerPresent) await shot('reader-text');
else {
  results.push({ name: 'reader-text', missing: '未进入阅读器', visibleButtons: await visibleButtons() });
  await shot('reader-text');
}

/* ────────────────────────── 3. 屏 8b：唤出 chrome ────────────────────────── */

{
  const viewport = page.viewportSize();
  await page.mouse.click(viewport.width / 2, viewport.height / 2);
  await page.waitForTimeout(1400);
  await shot('reader-chrome');
}

/* ────────────────────────── 4. 屏 9：听书面板 ────────────────────────── */

if (await tryClick(['听书', '朗读', '开始朗读', '听书模式'])) {
  await page.waitForTimeout(1800);
  await shot('reader-listening');
  await page.keyboard.press('Escape').catch(() => {});
  await page.waitForTimeout(700);
} else {
  results.push({ name: 'reader-listening', missing: '未找到听书入口', visibleButtons: await visibleButtons() });
}

/* ────────────────────────── 5. 屏 10 / 11：词典与选段 ────────────────────────── */

/**
 * 选段：**长按不动**。
 *
 * Android 的 `readerTextLongPress` 是「按下 → 500ms 内不移动 → 触发」，移动超过
 * touchSlop 就放弃。此前脚本用「按下 → 移动 170px → 抬起」，正好落在「放弃」分支，
 * 于是截到的是浏览器原生蓝选区、面板从未出现（`reader-dictionary` 一直是 missing）。
 * 现在按 Android 的手势来：按下 → 等 900ms → 抬起。
 *
 * 另一处必要前置：`showBars` 为真时 `.rd-scrim`（`z-index: 20` 的整屏 `<button>`）
 * 铺在正文之上，pointerdown 落在 scrim 上，长按永远到不了正文。而且 scrim 的
 * 顶部 57px / 底部 114px 被上下栏（`z-index: 30`）盖住，**用坐标点不准**。
 * 因此直接对 scrim 派发它自己的 `pointerdown`（这正是生产代码里关菜单的那条路径）。
 */
for (let attempt = 0; attempt < 3; attempt += 1) {
  const closed = await page.evaluate(() => {
    const scrim = document.querySelector('.rd-scrim');
    if (scrim === null) return true;
    scrim.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    return false;
  });
  if (closed) break;
  await page.waitForTimeout(700);
}
const paragraph = page.locator('.rd-text, .rd-body').first();
if ((await paragraph.count()) > 0) {
  const box = await paragraph.boundingBox();
  if (box !== null) {
    await page.mouse.move(box.x + 40, box.y + box.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(900);
    const sheetUp = (await page.locator('.wenku-sheet').count()) > 0;
    await page.mouse.up();
    await page.waitForTimeout(1200);
    await shot('reader-selection');
    if (!sheetUp) {
      results.push({ name: 'reader-selection', missing: '长按后未出现选段面板', visibleButtons: await visibleButtons() });
    }

    if (await tryClick(['查词', '词典', '释义'])) {
      await page.waitForTimeout(1600);
      await shot('reader-dictionary');
      await page.keyboard.press('Escape').catch(() => {});
      await page.waitForTimeout(700);
    } else {
      results.push({ name: 'reader-dictionary', missing: '选段菜单无词典入口', visibleButtons: await visibleButtons() });
    }
  } else {
    results.push({ name: 'reader-selection', missing: '段落没有可点击区域' });
  }
} else {
  results.push({ name: 'reader-selection', missing: '未找到正文段落', visibleButtons: await visibleButtons() });
}

// 退出阅读器
await page.keyboard.press('Escape').catch(() => {});
await page.waitForTimeout(500);
await tryClick(['返回', '退出阅读', '关闭']);
await page.waitForTimeout(2200);

/* ────────────────────────── 6. 屏 12：漫画阅读器 ────────────────────────── */

// 离线样书里有 `Ciallo Comic Demo.cbz`（seed 的第三本）。卡片选择器不可靠
// （书架卡片类名随主题变化），改走与小说同一条 store 导航入口。
const comicOpened = await openReaderViaStore('comic');
if (comicOpened) {
  await page.waitForTimeout(3600);
  await shot('comic-reader');
} else {
  results.push({ name: 'comic-reader', missing: 'store 导航未进入漫画阅读器', visibleButtons: await visibleButtons() });
}
// 回主界面（漫画阅读器没有 Escape 处理，直接经 store 回 main）
await page.evaluate(async () => {
  const mod = await import('/src/ui/state/appStore.ts');
  mod.useAppStore.getState().setRoute('main');
});
await page.waitForTimeout(1600);

/* ────────────────────────── 7. 屏 13：神回 + 尾屏 ────────────────────────── */

/**
 * 神回页要两条数据同时成立才看得见：
 *   ① 统计页不是空态（`reading_records` 至少一行）—— 否则 `GodRankingCard` 不渲染；
 *   ② 至少一条神回（`god_moments` 一行）—— 否则排行榜是空态。
 * 两条都走**生产写入 API**（`bookRepository.addReadingTime` / `saveGodMoment`），
 * 不直接改 IndexedDB。
 */
const seededGod = await page.evaluate(async () => {
  const storeMod = await import('/src/ui/state/appStore.ts');
  const store = storeMod.useAppStore;
  const books = store.getState().books ?? [];
  const novel = books.find((b) => String(b.title ?? '') === 'Ciallo Listening Demo') ?? books[0];
  if (!novel) return { ok: false, error: '书库为空' };
  const today = new Date();
  const dateStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  // ① 造一条阅读记录（让统计页退出空态）
  const repo = storeMod.getBookRepository();
  const seededRecord = repo !== null
    ? await repo.addReadingTime(Number(novel.id), String(novel.title ?? ''), [{ date: dateStr, seconds: 600 }])
    : false;
  // ② 写一条神回（与 seed 同形：bookId 是字符串 id，chapterId 唯一）
  const godMod = await import('/src/core/god/godMoments.ts');
  const saved = godMod.saveGodMoment({
    bookId: `local_${String(novel.id)}`,
    chapterId: `capture_${String(novel.id)}_1`,
    bookTitle: String(novel.title ?? '本地样书'),
    chapterTitle: String(store.getState().chapters?.[0]?.title ?? '第一章 早晨的图书馆'),
    chapterNumber: 1,
    title: '第一次读完这一章',
    titleIsCustom: true,
    rating: 5,
    note: '捕获脚本造的神回条目（生产 API 写入）。',
  });
  store.getState().setRoute('godRanking');
  return { ok: true, id: saved.id, dateStr, seededRecord };
});
if (seededGod.ok) {
  await page.waitForTimeout(2600);
  await shot('god');
} else {
  results.push({ name: 'god', missing: `神回数据未写入：${String(seededGod.error ?? '')}`, visibleButtons: await visibleButtons() });
}

writeFileSync(
  path.join(root, '.tmp', 'capture-screens-8-13.json'),
  JSON.stringify({ results, errors: errors.slice(0, 20) }, null, 2),
  { encoding: 'utf8' },
);
console.log(JSON.stringify({ results, errors: errors.slice(0, 10) }, null, 2));
await browser.close();
