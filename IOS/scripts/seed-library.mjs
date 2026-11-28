/**
 * `seed-library.mjs` —— 让 iOS 侧书库与 Android 装载**同一批书**，以便逐屏对拍。
 *
 * ## 为什么不能只用 filechooser
 *
 * `pickFiles()`（`src/platform/capabilities.ts:484`）创建的 `<input type=file>` 是
 * `display:none`。Playwright 在 WebKit 下对**隐藏 input** 的 `input.click()` 不派发
 * `filechooser` 事件（Chromium 会），所以 `page.on('filechooser')` 永远等不到。
 *
 * ## 做法
 *
 * 在页面里**先 hook `document.createElement`**，抓住 `pickFiles` 造出来的那个 input；
 * 然后 `page.evaluate` 造 `File` → `DataTransfer` → 赋给 `input.files` → 派发 `change`。
 * 之后 `pickFiles` 的 `change` 监听器照常跑：读 `arrayBuffer()`、resolve PickedFile[],
 * 再走生产导入函数 `importLocalBook` + DB 写入。
 *
 * 换句话说：**被绕开的只有「系统文件选择器」这一层平台原语**，
 * 从 `pickFiles` 的 change 处理到入库的全部代码都是生产路径。
 * 这与「用 filechooser 选文件」在语义上等价，只是 WebKit 上必须这么喂。
 *
 * 用法：node scripts/seed-library.mjs [baseUrl]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { webkit, devices } from '@playwright/test';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const baseUrl = process.argv[2] ?? 'http://127.0.0.1:4180/';

const SEED = [
  path.resolve(root, '..', '.tmp', 'books', 'alice.epub'),
  path.resolve(root, '..', '.tmp', 'books', 'Ciallo Listening Demo.txt'),
].filter((p) => {
  if (fs.existsSync(p)) return true;
  console.error(`MISS 样本不存在：${p}`);
  return false;
});
if (SEED.length === 0) process.exit(1);

/** 样本转成可注入页面的 base64 + 元信息。 */
const payloads = SEED.map((p) => ({
  name: path.basename(p),
  type: p.endsWith('.epub') ? 'application/epub+zip' : 'text/plain',
  base64: fs.readFileSync(p).toString('base64'),
}));

const browser = await webkit.launch();
const context = await browser.newContext({ ...devices['iPhone 14 Pro'] });
const page = await context.newPage();

const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => {
  if (m.type() === 'error' && !/Access-Control|HTTP2|Failed to load resource|User-Agent/i.test(m.text())) {
    errors.push(m.text());
  }
});

/**
 * 在文档加载前 hook **`HTMLInputElement.prototype.click`**。
 *
 * ⚠️ 不能 hook `document.createElement` 然后读 `el.type`：`pickFiles()` 的顺序是
 *     `createElement('input')` → `input.type = 'file'`，
 *     创建那一刻 `type` 还是默认的 `"text"`，判定永远不成立（第一版就是这么错的，
 *     而 `window.__lastFileInput !== null` 在 `undefined` 时恒为 `true`，把错误藏了起来）。
 *
 * `input.click()` 发生在 type/accept/multiple 都设好之后，此时抓 `this` 一定拿到对的那个。
 */
await page.addInitScript(() => {
  const originalClick = HTMLInputElement.prototype.click;
  HTMLInputElement.prototype.click = function patchedClick(...args) {
    if (this.type === 'file') {
      window.__lastFileInput = this;
    }
    return originalClick.apply(this, args);
  };
});

await page.goto(baseUrl, { waitUntil: 'networkidle', timeout: 60_000 });
await page.waitForTimeout(3400);

const skip = page.getByRole('button', { name: '跳过' });
if ((await skip.count()) > 0) {
  await skip.first().click();
  await page.waitForTimeout(2400);
}

/** 点导入入口 → 等到 input 出现 → 注入 File → 等入库。 */
async function importOnce() {
  await page.evaluate(() => {
    window.__lastFileInput = null;
  });

  /**
   * 空书架与有书架时入口不同（`HomePage.tsx:1471` 的注释就是这么写的）：
   *   · 空书架 → `BUTTON.hp-empty__import`「或者 导入本地 TXT / EPUB / Comic 文件」
   *   · 有书架 → `ActionChip`「导入新书」（`.home-shelf-header__actions` 内）
   * 两者都调同一个 `handleImport`，所以按 DOM 结构定位而不是按可访问名碰运气。
   */
  const emptyImport = page.locator('.hp-empty__import');
  const chipImport = page.getByRole('button', { name: '导入新书' });
  if ((await emptyImport.count()) > 0) {
    await emptyImport.first().click();
  } else if ((await chipImport.count()) > 0) {
    await chipImport.first().click();
  } else {
    throw new Error('未找到导入入口（既无 .hp-empty__import 也无「导入新书」）');
  }

  // 等 pickFiles 造出 input
  let ready = false;
  for (let i = 0; i < 60; i += 1) {
    ready = await page.evaluate(() => window.__lastFileInput !== null);
    if (ready) break;
    await page.waitForTimeout(100);
  }
  if (!ready) throw new Error('pickFiles 未创建 input');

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
  return injected;
}

const injected = await importOnce();
await page.waitForTimeout(2500);

const titles = await page.evaluate(() => {
  const nodes = [...document.querySelectorAll('[class*="book-card"] [class*="title"], [class*="hero__book-title"]')];
  return [...new Set(nodes.map((n) => (n.textContent ?? '').trim()).filter(Boolean))];
});

console.log(
  JSON.stringify(
    { seeded: payloads.map((p) => p.name), injected, titles, errors: errors.slice(0, 6) },
    null,
    2,
  ),
);
await page.screenshot({ path: path.join(root, 'docs', 'UI_PARITY', 'ios-home-seeded.png') });
await browser.close();
