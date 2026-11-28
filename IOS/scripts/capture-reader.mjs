/**
 * `capture-reader.mjs` —— 阅读器逐态截图（§三-8）。
 *
 * 阅读器有多个状态，每个都要和 Android 对拍：
 *   · `reader-text`       正文（顶/底栏隐藏，默认态）
 *   · `reader-chrome`     点中区唤出顶/底栏
 *   · `reader-settings`   排版设置面板
 *   · `reader-toc`        目录
 *   · `reader-listening`  听书面板
 *   · `reader-dictionary` 词典
 *   · `reader-selection`  选段
 *
 * 前提：书库已 seed（`scripts/seed-library.mjs`）。
 *
 * ⚠️ 每次都要新建 context —— localStorage / IndexedDB 里的「已读过」状态会串味。
 * 这里刻意**复用同一个 context** 跑完所有态：阅读器内部的页面状态需要连贯，
 * 但每态截图前会 `waitForTimeout` 让动画落定。
 *
 * 用法：node scripts/capture-reader.mjs [baseUrl]
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdirSync } from 'node:fs';
import { webkit, devices } from '@playwright/test';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const baseUrl = process.argv[2] ?? 'http://127.0.0.1:4180/';
const outDir = path.join(root, 'docs', 'UI_PARITY');
mkdirSync(outDir, { recursive: true });

const EXTERNAL = /Access-Control|HTTP2 framing|access control checks|Failed to load resource|User-Agent is not allowed|receiving data from the peer/i;

const browser = await webkit.launch();
const context = await browser.newContext({ ...devices['iPhone 14 Pro'] });
const page = await context.newPage();

const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
page.on('console', (m) => {
  if (m.type() === 'error' && !EXTERNAL.test(m.text())) errors.push(`console.error: ${m.text()}`);
});

/** 让 `pickFiles` 的隐藏 input 可被注入（见 seed-library.mjs 的说明）。 */
await page.addInitScript(() => {
  const originalClick = HTMLInputElement.prototype.click;
  HTMLInputElement.prototype.click = function patchedClick(...args) {
    if (this.type === 'file') window.__lastFileInput = this;
    return originalClick.apply(this, args);
  };
});

const results = [];

async function shot(name) {
  const file = path.join(outDir, `ios-${name}.png`);
  await page.screenshot({ path: file });
  results.push({ name, file: path.relative(root, file) });
  console.log(`  shot ${name}`);
}

await page.goto(baseUrl, { waitUntil: 'networkidle', timeout: 60_000 });
await page.waitForTimeout(3400);

const skip = page.getByRole('button', { name: '跳过' });
if ((await skip.count()) > 0) {
  await skip.first().click();
  await page.waitForTimeout(2400);
}

/* ── 进阅读器：点「继续阅读」 ── */
const continueBtn = page.locator('.hp-btn-continue');
if ((await continueBtn.count()) === 0) {
  console.error('MISS 书库为空，「继续阅读」不存在 —— 先跑 seed-library.mjs');
  await browser.close();
  process.exit(1);
}
await continueBtn.first().click();
await page.waitForTimeout(4200);
await shot('reader-text');

/* ── 唤出 chrome：点屏幕中区（ReaderScreen 的 tap zone） ── */
const viewport = page.viewportSize();
await page.mouse.click(viewport.width / 2, viewport.height / 2);
await page.waitForTimeout(1400);
await shot('reader-chrome');

/* ── 排版设置：底栏里的「排版」入口 ── */
const layoutEntry = page.getByRole('button', { name: /排版|设置/ }).first();
if ((await layoutEntry.count()) > 0) {
  await layoutEntry.click();
  await page.waitForTimeout(1500);
  await shot('reader-settings');
  await page.keyboard.press('Escape').catch(() => {});
  await page.waitForTimeout(800);
} else {
  results.push({ name: 'reader-settings', missing: '未找到排版入口' });
}

/* ── 其余面板：把可见按钮名打出来，便于下一轮精确定位 ── */
const visibleButtons = await page.evaluate(() => {
  const out = [];
  for (const el of document.querySelectorAll('button, [role="button"]')) {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    const label = (el.getAttribute('aria-label') ?? el.textContent ?? '').trim();
    if (label !== '') out.push(label.slice(0, 24));
  }
  return [...new Set(out)];
});

console.log(
  JSON.stringify(
    {
      results,
      fatalErrors: errors,
      visibleButtons: visibleButtons.slice(0, 50),
    },
    null,
    2,
  ),
);
await browser.close();
if (errors.length > 0) process.exitCode = 1;
