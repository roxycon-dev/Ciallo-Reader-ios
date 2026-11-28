import { expect, test, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

/**
 * 生产构建「最小开机自检」—— 对着 dist 产物跑，不是 dev server。
 *
 * 存在意义：`smoke.spec.ts` 只证明「#root 有文本 + 没异常」，`reading-flow.spec.ts`
 * 之类要先导入一本书。这条 spec 只回答一个问题：**真实浏览器引擎里，主壳和四个
 * 主界面到底渲不渲染得出来**。四个断言面：
 *   1. 主壳出现（引导页存在时点「跳过」，不 force）
 *   2. 底部 tab 栏渲染且五个 tab 项都在
 *   3. 书架面渲染出空态或书列表
 *   4. 设置面渲染出分区标题（`.settings-section-header`）
 *   5. 统计 tab 渲染（有数据的列表，或空态 `stats_empty_state`）
 *
 * 每面截一张图到 `.tmp_logs/smoke/`。刻意**不做** fullPage 截图：WebKit 在长列表
 * 页截全屏会等字体 + 合成，本仓 `reading-flow.spec.ts` 已因此踩过超时。
 *
 * 运行：`CI=1 E2E_BASE_URL=http://127.0.0.1:4399 npx playwright test tests/e2e/smoke-boot.spec.ts`
 */

const SHOT_DIR = path.resolve(process.cwd(), '.tmp_logs/smoke');

/**
 * 等一帧真的被合成器画出来再截图。
 *
 * 实测（WebKit / Windows，dpr 1.5）：DOM 断言一通过就立刻 `page.screenshot()`，
 * 截到的是**未绘制的合成帧** —— 只有背景色 + tab 栏，内容区全空（37 KB / 292 个
 * 唯一颜色，而稳定后是 80 KB / 1116 个）。DOM 是可见的、hit-test 也命中，纯粹是
 * 首帧合成滞后。所以截图前补「两帧 rAF + 一段固定沉降」，让留档图能当证据用。
 */
async function settle(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      }),
  );
  await page.waitForTimeout(350);
}

async function capture(page: Page, name: string): Promise<string> {
  await settle(page);
  fs.mkdirSync(SHOT_DIR, { recursive: true });
  const file = path.join(SHOT_DIR, `${name}.png`);
  const buffer = await page.screenshot({ path: file, animations: 'disabled', timeout: 20_000 });
  expect(buffer.byteLength, `截图 ${name} 是空文件`).toBeGreaterThan(0);
  return file;
}

/** 冷启动：开屏 → 引导页（首装）/ 主壳。引导页存在就点「跳过」，不 force。 */
async function enterShell(page: Page): Promise<void> {
  await page.goto('/');
  const onboarding = page.getByTestId('onboarding_screen');
  const shell = page.locator('.main-shell');
  // 两者谁先到都算「离开 splash」；15s 是既有 e2e 的同一预算。
  await expect
    .poll(
      async () => (await shell.count()) > 0 || (await onboarding.count()) > 0,
      { timeout: 20_000, message: '开屏后既没有引导页也没有主壳' },
    )
    .toBe(true);
  if ((await shell.count()) === 0) {
    const skip = page.getByTestId('onboarding_skip_button');
    await expect(skip).toBeVisible({ timeout: 20_000 });
    await skip.click(); // 真实点击，不 force
  }
  await expect(shell).toBeVisible({ timeout: 20_000 });
}

test.describe('生产构建 · 开机自检', () => {
  test('主壳 + tab 栏 + 书架 + 设置 + 统计 都渲染', async ({ page }) => {
    test.setTimeout(120_000);
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));

    await enterShell(page);

    /* ── 面 1：主壳 + 底部 tab 栏 ───────────────────────────────────── */
    const tabBar = page.locator('.app-tabbar-shell');
    await expect(tabBar).toBeVisible({ timeout: 15_000 });

    const tabItems = tabBar.locator('button');
    await expect(tabItems).toHaveCount(5, { timeout: 10_000 });

    const labels = ['书库', '发现', '书架', '统计', '设置'];
    for (const label of labels) {
      await expect(tabBar.getByRole('button', { name: label, exact: true })).toBeVisible({
        timeout: 10_000,
      });
    }
    await capture(page, '01-shell-tabbar');

    /* ── 面 2：书架（冷启动落点 'bookshelf'） ───────────────────────── */
    // 空态（首装）或列表/3D 书架（有书）二者必居其一。
    const shelfEmpty = page.getByTestId('books_empty_state');
    const shelfList = page.locator('.home-3d-shelf, .hp-book-card');
    await expect
      .poll(async () => (await shelfEmpty.count()) > 0 || (await shelfList.count()) > 0, {
        timeout: 25_000,
        message: '书架既没有空态（books_empty_state）也没有书列表',
      })
      .toBe(true);
    if ((await shelfEmpty.count()) > 0) {
      // 首装路径：空态必须是有内容的（标题 + 文案），不是空壳 div。
      await expect(shelfEmpty).toBeVisible({ timeout: 10_000 });
      await expect(shelfEmpty.locator('.empty-state__title')).toContainText('书架空空如也', {
        timeout: 10_000,
      });
    }
    await capture(page, '02-bookshelf');

    /* ── 面 3：设置 ────────────────────────────────────────────────── */
    await page.getByRole('button', { name: '设置', exact: true }).click();
    const settingsList = page.locator('.settings-list');
    await expect(settingsList).toBeVisible({ timeout: 20_000 });

    const sectionHeaders = settingsList.locator('.settings-section-header');
    // 设置页固定有「书库与发现 / 开屏海报设置 / 软件背景设置 …」若干个分区。
    expect(await sectionHeaders.count(), '设置页一个分区标题都没渲染').toBeGreaterThanOrEqual(3);
    const headerTexts = (await sectionHeaders.allInnerTexts()).map((text) => text.trim());
    for (const required of ['书库与发现', '数据管理', '关于']) {
      expect(headerTexts, `设置分区缺少「${required}」，实际：${headerTexts.join(' | ')}`).toContain(
        required,
      );
    }
    await capture(page, '03-settings');

    /* ── 面 4：统计 ────────────────────────────────────────────────── */
    await page.getByRole('button', { name: '统计', exact: true }).click();
    const statsPage = page.locator('.statistics-list');
    await expect(statsPage).toBeVisible({ timeout: 20_000 });
    await expect(page.locator('.tab-screen-header__title').first()).toHaveText('阅读统计', {
      timeout: 10_000,
    });
    // 空态或有数据，二者必居其一。
    const statsEmpty = page.getByTestId('stats_empty_state');
    const statsData = page.locator('.stats-period-card, .stats-mini-card, .stats-empty');
    await expect
      .poll(async () => (await statsEmpty.count()) > 0 || (await statsData.count()) > 0, {
        timeout: 20_000,
        message: '统计页既没有 stats_empty_state 也没有数据卡片',
      })
      .toBe(true);
    if ((await statsEmpty.count()) > 0) {
      await expect(statsEmpty).toBeVisible({ timeout: 10_000 });
      await expect(statsEmpty).toContainText('暂无阅读统计记录', { timeout: 10_000 });
    }
    await capture(page, '04-statistics');

    /* ── 回到书架，确认 tab 栏仍然完整（切 tab 不炸壳） ─────────────── */
    await page.getByRole('button', { name: '书架', exact: true }).click();
    await expect(tabBar).toBeVisible({ timeout: 10_000 });

    expect(errors, `未捕获异常：\n${errors.join('\n')}`).toEqual([]);
  });
});
