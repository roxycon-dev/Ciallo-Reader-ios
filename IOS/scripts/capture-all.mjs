/**
 * `capture-all.mjs` —— 确定性的逐屏截图（每屏独立 context，互不污染）。
 *
 * 导航路径显式写死，并记录**逻辑视口尺寸**（`page.viewportSize()`），
 * 供 `make-side-by-side.mjs` 做「按逻辑单位归一化」—— 不记录的话并排图
 * 会因为 Android 411dp vs iOS 393pt 的宽度差而看起来「iOS 全都更大」。
 *
 * 用法：node scripts/capture-all.mjs [baseUrl]
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { webkit, devices } from '@playwright/test';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const baseUrl = process.argv[2] ?? 'http://127.0.0.1:4180/';
const outDir = path.join(root, 'docs', 'UI_PARITY');
mkdirSync(outDir, { recursive: true });

/** Android 模拟器 1.6.6 的逻辑参数（Pixel 6，1080×1920 @ 2.625）。 */
const ANDROID_LOGICAL = { width: 1080 / 2.625, height: 1920 / 2.625, density: 2.625 };

const SCREENS = [
  { name: 'theme-onboarding', nav: 'none' },
  { name: 'home', nav: 'skip' },
  { name: 'library', nav: 'tab:书库' },
  { name: 'discover', nav: 'tab:发现' },
  { name: 'shelf', nav: 'tab:书架' },
  { name: 'statistics', nav: 'tab:统计' },
  { name: 'settings', nav: 'tab:设置' },
];

/**
 * 与 **Android 模拟器同一批**样书。
 *
 * 为什么必须导入：`03-home` 的 Δ212 一直是「内容不同」（Android 有 10 本书、iOS 空书架），
 * 不是渲染差异。`docs/UI_PARITY/README.md` 把它记为「需同一批数据才能对拍，属下一轮
 * 的数据准备」。Android 侧那 10 本里，会话可复现的是这三本（其余来自上次的下载/备份）：
 *
 *   · `Ciallo Listening Demo.txt`  ← 听书/词典/选段三屏的样书（两侧必须同一本）
 *   · `alice.epub`                ← EPUB 路径
 *   · `Ciallo Comic Demo.cbz`      ← 漫画路径（12-comic 的页面区对拍）
 *
 * 导入走**生产路径**（`pickFiles` 那层平台原语之外的代码全是生产的），
 * 与 `capture-screens-8-13.mjs` 同一套做法。
 */
const SEED_BOOKS = [
  ['alice.epub', 'application/epub+zip'],
  ['Ciallo Listening Demo.txt', 'text/plain'],
  ['Ciallo Comic Demo.cbz', 'application/zip'],
  /*
   * Android 模拟器上那本漫画的原文件（`adb pull /sdcard/Download/…`）。
   * 加进来是为了让 `12-comic` 的**页面区**也可对拍 —— 上一轮两侧是不同漫画，
   * 页面区 Δ 无论多少都无意义（读的是两张不同的画）。
   */
  ['Pepper and Carrot - Potion of Flight.cbz', 'application/zip'],
];

function seedPayloads() {
  const dir = path.resolve(root, '..', '.tmp', 'books');
  const payloads = [];
  for (const [name, type] of SEED_BOOKS) {
    const file = path.join(dir, name);
    if (!existsSync(file)) continue;
    payloads.push({ name, type, base64: readFileSync(file).toString('base64') });
  }
  return payloads;
}

/** 让 `pickFiles()` 造的隐藏 input 可被注入（WebKit 不对 display:none 的 input 派发 filechooser）。 */
async function installFileInputHook(page) {
  await page.addInitScript(() => {
    const originalClick = HTMLInputElement.prototype.click;
    HTMLInputElement.prototype.click = function patchedClick(...args) {
      if (this.type === 'file') window.__lastFileInput = this;
      return originalClick.apply(this, args);
    };
  });
}

/** 按生产路径导入样书（与 Android 侧那 10 本里的同名三本对齐）。 */
async function seedLibrary(page, payloads) {
  if (payloads.length === 0) return { imported: 0, reason: '.tmp/books 为空' };
  await page.evaluate(() => { window.__lastFileInput = null; });
  const emptyImport = page.locator('.hp-empty__import');
  const chipImport = page.getByRole('button', { name: '导入新书' });
  /*
   * 空态入口是**等出来的**（`loadLibrary()` 完成后空态才挂载）。最多等 10 s。
   * 上一版直接 `count()` 拿到 0 就 `return`，于是静默跳过导入，
   * 截图里书架是空的而脚本一路显示「成功」。
   */
  let entry = null;
  for (let i = 0; i < 100 && entry === null; i += 1) {
    if ((await emptyImport.count()) > 0) entry = emptyImport.first();
    else if ((await chipImport.count()) > 0) entry = chipImport.first();
    else await page.waitForTimeout(100);
  }
  if (entry === null) return { imported: 0, reason: '10s 内未出现导入入口' };
  try {
    await entry.click();
  } catch {
    return { imported: 0, reason: '导入入口不可点' };
  }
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
  if (!injected.ok) return { imported: 0, reason: injected.error };
  await page.waitForTimeout(5000);
  /*
   * 核实真的落库 —— 用 **DOM**，不用 `import()` 读 store。
   *
   * 原因：Vite dev 下 `import('/src/ui/state/appStore.ts')` 的求值实例与页面自身
   * 的那个可能不同（实测 DOM 里已有「正在阅读」卡片与「默认 10」计数，
   * 而 `import()` 拿到的 `books` 仍是 `[]`）。核实要看**用户可见**的事实。
   */
  const visible = await page.evaluate(() => {
    const empty = document.querySelector('.hp-empty');
    const shelfCards = document.querySelectorAll('.hp-book-card').length;
    const section = document.querySelector('.home-shelf, .home-collection');
    return {
      emptyState: empty !== null,
      shelfCards,
      hasCollection: section !== null,
    };
  });
  const landed = !visible.emptyState && (visible.shelfCards > 0 || visible.hasCollection);
  return {
    imported: landed ? injected.count : 0,
    visible,
    reason: landed ? undefined : '导入后页面仍是空态',
  };
}

/** 外链噪声：第三方书源在浏览器里的 CORS / HTTP2 失败，与本轮 UI 无关。 */
const EXTERNAL =
  /Access-Control-Allow|HTTP2 framing|access control checks|Failed to load resource|User-Agent is not allowed|receiving data from the peer|vomicmh|bilimanga|iqtao|pufeimh|sxchex|alipaypay|s3file|mangadex|wikipedia|anilist/i;

async function captureOne(browser, screen, payloads) {
  let lastError = null;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const context = await browser.newContext({ ...devices['iPhone 14 Pro'] });
    const page = await context.newPage();
    await installFileInputHook(page);
    const errors = [];
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(`console.error: ${m.text()}`);
    });

    try {
      await page.goto(baseUrl, { waitUntil: 'networkidle', timeout: 60_000 });
      await page.waitForTimeout(3200 + attempt * 600);

      if (screen.nav === 'skip' || screen.nav.startsWith('tab:')) {
        const skip = page.getByRole('button', { name: '跳过' });
        if ((await skip.count()) > 0) {
          await skip.first().click();
          await page.waitForTimeout(2400);
        }
      }
      /*
       * 与 Android 侧同一批样书（见 `SEED_BOOKS` 的注释）：`03-home` 的 Δ212 是内容差异，
       * 「Android 有 10 本、iOS 空书架」，不是渲染差异。导入之后两侧才有可比性。
       */
      const seeded = await seedLibrary(page, payloads);
      if (screen.nav.startsWith('tab:')) {
        const label = screen.nav.slice(4);
        const items = page.locator('.app-tabbar-item');
        const count = await items.count();
        if (count === 0) {
          lastError = `tabbar 未渲染（attempt ${String(attempt)}）`;
          await context.close();
          continue;
        }
        let clicked = false;
        for (let i = 0; i < count; i += 1) {
          const item = items.nth(i);
          const text = ((await item.textContent()) ?? '').trim();
          if (!text.startsWith(label)) continue;
          await item.click({ force: true });
          clicked = true;
          break;
        }
        if (!clicked) {
          lastError = `未找到 tab「${label}」（共 ${String(count)} 项）`;
          await context.close();
          continue;
        }
        await page.waitForTimeout(2600);
      }

      const mounted = await page.evaluate(() => {
        const route = document.querySelector('.app-route');
        return route !== null && (route.textContent ?? '').trim().length > 20;
      });
      if (!mounted) {
        lastError = `目标页未挂载（attempt ${String(attempt)}）`;
        await context.close();
        continue;
      }

      const viewport = page.viewportSize();
      const scale = await page.evaluate(() => window.devicePixelRatio);
      const file = path.join(outDir, `ios-${screen.name}.png`);
      await page.screenshot({ path: file });

      const external = errors.filter((e) => EXTERNAL.test(e));
      const fatal = errors.filter((e) => !EXTERNAL.test(e));
      await context.close();
      return {
        screen: screen.name,
        file: path.relative(root, file),
        viewport,
        devicePixelRatio: scale,
        externalErrors: external.length,
        fatalErrors: fatal,
        attempt,
        seeded,
      };
    } catch (error) {
      lastError = error.message;
      await context.close();
    }
  }
  return { screen: screen.name, missing: lastError };
}

const browser = await webkit.launch();
const results = [];

/* 样书只读一次（3 本约 2.3 MB → base64 约 3.1 MB），逐屏复用。 */
const payloads = seedPayloads();
if (payloads.length === 0) {
  console.warn('⚠️ .tmp/books 为空 —— 截图里的书架会是空态（与 Android 的 10 本不可比）');
} else {
  console.log(`样书 ${String(payloads.length)} 本：${payloads.map((p) => p.name).join(
)}`);
}

for (const screen of SCREENS) {
  const result = await captureOne(browser, screen, payloads);
  results.push(result);
  if (result.missing !== undefined) {
    console.log(`${screen.name.padEnd(18)} FAIL ${result.missing}`);
  } else {
    console.log(
      `${screen.name.padEnd(18)} fatal=${String(result.fatalErrors.length)} external=${String(result.externalErrors)} attempt=${String(result.attempt)} viewport=${String(result.viewport?.width)}×${String(result.viewport?.height)}@${String(result.devicePixelRatio)}x`,
    );
    for (const f of result.fatalErrors.slice(0, 4)) console.log(`   ⚠️ ${f.slice(0, 150)}`);
  }
}

await browser.close();
writeFileSync(
  path.join(root, '.tmp', 'capture-all.json'),
  JSON.stringify({ android: ANDROID_LOGICAL, results }, null, 1),
  'utf8',
);
const totalFatal = results.reduce((n, r) => n + (r.fatalErrors?.length ?? 0) + (r.fatal ? 1 : 0), 0);
console.log(`\n总计 fatal error：${String(totalFatal)}`);
if (totalFatal > 0) process.exitCode = 1;
