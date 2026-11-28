/**
 * `capture-parity.mjs` —— 逐屏截图（iOS 侧），用于 `docs/UI_PARITY/` 的并排对比。
 *
 * 与 `webkit-smoke.mjs` 的区别：那个只截首页首屏；这个按 §三 的 13 屏清单逐屏导航 +
 * 截图，并把**控制台错误**逐屏记录下来（§五.6 要求 0 error）。
 *
 * Web 侧没有原生 Tab 点击 API，所以用可访问名定位（按钮文字与 Android 一致：
 * 书库 / 发现 / 书架 / 统计 / 设置）。任何一屏拿不到就记 `missing`，**不伪造**。
 *
 * 用法：node scripts/capture-parity.mjs [baseUrl] [outDir]
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdirSync } from 'node:fs';
import { webkit, devices } from '@playwright/test';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const baseUrl = process.argv[2] ?? 'http://127.0.0.1:4180/';
const outDir = path.resolve(root, process.argv[3] ?? 'docs/UI_PARITY');
mkdirSync(outDir, { recursive: true });

/** §三 的屏清单：`name` 与 `android-<name>.png` 一致，`tab` 是可访问名。 */
const SCREENS = [
  { name: 'theme-onboarding', how: 'first-paint', note: '全局底色/主题（首屏即 onboarding）' },
  { name: 'home', how: 'skip-onboarding-then-shelf', note: '首页/书架' },
  { name: 'library', how: 'tab', tab: '书库', note: '书库' },
  { name: 'discover', how: 'tab', tab: '发现', note: '发现' },
  { name: 'shelf', how: 'tab', tab: '书架', note: '书架 tab' },
  { name: 'statistics', how: 'tab', tab: '统计', note: '统计' },
  { name: 'settings', how: 'tab', tab: '设置', note: '设置' },
];

const browser = await webkit.launch();
const context = await browser.newContext({
  ...devices['iPhone 14 Pro'],
  /**
   * 每次截图都从服务端重新取资源。构建产物文件名带 hash，但 `index.html` 本身
   * 与 `serve-web` 的 304 协商会让旧 CSS 留在 WebKit 缓存里 —— 导致「改了 CSS、
   * 截出来还是上一版」的假阴性。`bypassCSP` 不用；这里只用 bypass 缓存。
   */
  bypassCSP: false,
});
await context.route('**/*', async (route) => {
  const response = await route.fetch();
  await route.fulfill({ response, headers: { ...response.headers(), 'cache-control': 'no-store' } });
});
const page = await context.newPage();

const consoleErrors = [];
page.on('pageerror', (error) => consoleErrors.push(`pageerror: ${error.message}`));
page.on('console', (message) => {
  if (message.type() === 'error') consoleErrors.push(`console.error: ${message.text()}`);
});

const results = [];

async function shot(name) {
  const file = path.join(outDir, `ios-${name}.png`);
  await page.screenshot({ path: file });
  results.push({ name, file: path.relative(root, file), errors: consoleErrors.length });
}

try {
  await page.goto(baseUrl, { waitUntil: 'networkidle', timeout: 60_000 });
  await page.waitForTimeout(3500);
  await shot('theme-onboarding');

  // 跳过 onboarding：Android OnboardingScreen 有「跳过」按钮（同文案）
  const skip = page.getByRole('button', { name: '跳过' });
  if ((await skip.count()) > 0) {
    await skip.first().click();
    await page.waitForTimeout(2500);
  } else {
    results.push({ name: 'skip-onboarding', missing: '未找到「跳过」按钮' });
  }
  await shot('home');

  for (const screen of SCREENS) {
    if (screen.how !== 'tab') continue;
    const tabName = screen.tab;
    const button = page.getByRole('button', { name: tabName }).first();
    const tab = page.getByRole('tab', { name: tabName }).first();
    const locator = (await button.count()) > 0 ? button : (await tab.count()) > 0 ? tab : null;
    if (locator === null) {
      results.push({ name: screen.name, missing: `未找到 tab「${tabName}」` });
      continue;
    }
    await locator.click();
    await page.waitForTimeout(1800);
    await shot(screen.name);
  }
} catch (error) {
  results.push({ name: 'fatal', missing: error.message });
} finally {
  await browser.close();
}

console.log(JSON.stringify({ baseUrl, results, consoleErrors }, null, 2));
if (consoleErrors.length > 0) process.exitCode = 1;
