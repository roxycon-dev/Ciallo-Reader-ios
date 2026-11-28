import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { zipSync } from 'fflate';
import { encode } from 'fast-png';

test.beforeEach(({ page }) => {
  page.on('pageerror', (error) => console.error('[reading-flow]', error));
});
test.afterEach(async ({ page }, result) => {
  if (result.status !== result.expectedStatus) {
    console.error('[reading-layout]', await page.locator('.comic-engine-layer img').evaluateAll((images) => images.map((image) => {
      const ancestry = []; let element: Element | null = image;
      while (element && ancestry.length < 14) { const rect = element.getBoundingClientRect(); ancestry.push({ tag: element.tagName, class: element.className, w: rect.width, h: rect.height, display: getComputedStyle(element).display }); element = element.parentElement; }
      return ancestry;
    })));
    // 截图只用于留档：WebKit 在长列表页截全屏会等字体 + 合成，e2e 里会把它算成超时。

    // 需要留档时手动跑一次并临时放开这一行（或在 CI 上单独执行）。

    void 0;
  }
});

async function enterApp(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.getByTestId('onboarding_screen')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('onboarding_skip_button').click();
  await expect(page.locator('.main-shell')).toBeVisible({ timeout: 15_000 });
}

test('shelf category and active 3D book survive imports and reader return', async ({ page }) => {
  test.setTimeout(90_000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await enterApp(page);
  const bytes = readFileSync(new URL('../../parity/fixtures/readingRoundTrip.txt', import.meta.url));
  const file = (name: string, buffer = bytes) => ({ name: `${name}.txt`, mimeType: 'text/plain', buffer });
  const shelf = page.locator('.home-shelf');
  const importButton = shelf.getByRole('button', { name: '导入新书', exact: true });
  const pick = async (button: ReturnType<Page['getByRole']>, files: ReturnType<typeof file>[]) => {
    const chooser = page.waitForEvent('filechooser');
    await button.click();
    await (await chooser).setFiles(files);
  };
  await pick(page.getByTestId('empty_bookshelf_import_button'), [file('默认书架验收')]);
  await shelf.getByRole('button', { name: '新建分类', exact: true }).click();
  const categoryDialog = page.getByRole('dialog', { name: '新建书架分类', exact: true });
  await categoryDialog.getByRole('textbox', { name: '名称' }).fill('旅行验收');
  await categoryDialog.getByRole('button', { name: '新建', exact: true }).click();
  const category = shelf.getByRole('button', { name: /分类 旅行验收/ });
  await category.click();
  await pick(importButton, [file('旅行甲'), file('损坏文件', Buffer.alloc(0)), file('旅行乙')]);
  const report = page.getByRole('dialog', { name: '导入结果', exact: true });
  await expect(report).toContainText('成功 2 本，失败 1 本');
  await expect(report).toContainText('损坏文件.txt');
  await report.getByRole('button', { name: '完成', exact: true }).click();

  const archive = page.locator('.home-3d-shelf[data-wenku-active-index]');
  await expect(archive).toHaveAttribute('data-wenku-count', '2');
  await shelf.getByRole('button', { name: '切换列表', exact: true }).click();
  const card = (name: string) => page.locator('.hp-book-card').and(page.getByRole('button', { name, exact: true }));
  await expect(card('旅行甲')).toBeVisible();
  await expect(card('旅行乙')).toBeVisible();
  await expect(card('默认书架验收')).toHaveCount(0);
  await page.getByRole('button', { name: '统计', exact: true }).click();
  await page.getByRole('button', { name: '书架', exact: true }).click();
  await expect(category).toHaveAttribute('aria-pressed', 'true');
  await expect(card('旅行甲')).toBeVisible();

  await shelf.getByRole('button', { name: '切换 3D', exact: true }).click();
  const stage = archive.getByRole('listbox', { name: '3D 书架' });
  const original = await archive.getAttribute('data-wenku-active-index');
  await archive.getByRole('button', { name: '下一本', exact: true }).click();
  await expect(archive).not.toHaveAttribute('data-wenku-active-index', original ?? '');
  const chosen = await archive.getAttribute('data-wenku-active-index');
  await pick(importButton, [file('旅行丙')]);
  await expect(archive).toHaveAttribute('data-wenku-count', '3');
  await expect(archive).toHaveAttribute('data-wenku-active-index', chosen ?? '');

  const selected = stage.getByRole('option', { selected: true });
  await expect(selected).toHaveCount(1);
  const bookId = await selected.getAttribute('data-book-id');
  await stage.press('Enter');
  await expect(page.locator('.rd-stage')).toContainText('真正从本地 TXT', { timeout: 18_000 });
  await page.locator('.rd-stage').tap();
  await page.getByRole('button', { name: '返回', exact: true }).click();
  await expect(category).toHaveAttribute('aria-pressed', 'true');
  await expect(selected).toHaveAttribute('data-book-id', bookId ?? '');
});

test('device transfer is reachable from settings and explains native nearby access in browser preview', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', (error) => errors.push(error.message));
  await enterApp(page); await page.getByRole('button', { name: '设置', exact: true }).click();
  await page.getByRole('button', { name: '打开设备互传' }).click();
  await expect(page.locator('[data-route="deviceTransfer"]')).toBeVisible();
  await expect(page.getByText('附近设备互传需要安装后的 iOS 应用和本地网络权限。')).toBeVisible();
  expect(await page.locator('.device-transfer-page').evaluate((element) => element.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: `.tmp/device-transfer-${page.context().browser()?.browserType().name()}.png`, animations: 'disabled' });
  await page.getByRole('button', { name: '返回设置' }).click();
  // Leaving the paper route remounts the shell; bootstrapping can take a moment on WebKit.
  await expect(page.locator('.main-shell')).toBeVisible({ timeout: 25_000 });
  expect(errors).toEqual([]);
});

test('local TXT imports real chapters and resumes from the bookshelf', async ({ page }) => {
  test.setTimeout(60_000);
  const errors: string[] = []; page.on('pageerror', (error) => errors.push(error.message));
  await enterApp(page);
  const chooser = page.waitForEvent('filechooser');
  await page.getByTestId('empty_bookshelf_import_button').click();
  await (
    await chooser
  ).setFiles({
    name: '接力验收.txt',
    mimeType: 'text/plain',
    buffer: readFileSync(new URL('../../parity/fixtures/readingRoundTrip.txt', import.meta.url)),
  });
  await expect(page.getByText('接力验收', { exact: true }).first()).toBeVisible();
  await page.getByRole('button', { name: '继续阅读', exact: true }).click();
  await expect(page.locator('#root')).toContainText('真正从本地 TXT', { timeout: 15_000 });
  await expect(page.locator('.rd-stage')).toBeVisible();
  // 截图只用于留档：WebKit 在长列表页截全屏会等字体 + 合成，e2e 里会把它算成超时。

  // 需要留档时手动跑一次并临时放开这一行（或在 CI 上单独执行）。

  void 0;
  // Exercise actual timer ticks and its unmount flush, then read the persisted result through the statistics UI.
  await page.waitForTimeout(3100);
  await page.locator('.rd-stage').tap();
  await expect(page.getByRole('slider', { name: '本章进度' })).toBeVisible();
  await page.getByRole('button', { name: '下一章', exact: true }).click();
  await expect(page.locator('.rd-bar-title')).toHaveText('第二章 出发');
  await page.getByRole('button', { name: '返回', exact: true }).click();
  await page.getByRole('button', { name: '继续阅读', exact: true }).click();
  await expect(page.locator('.rd-stage')).toContainText('这是第二章的真实内容。');
  await page.locator('.rd-stage').tap();
  await page.getByRole('button', { name: '返回', exact: true }).click();
  await page.getByRole('button', { name: '统计', exact: true }).click();
  await expect(page.locator('.stats-weekly-detail-label')).toBeVisible();
  await expect(page.locator('.stats-cover-title')).toContainText('接力验收');
  expect(errors).toEqual([]);
});

test('novel touch layouts stay separate across page, scroll, and vertical reading', async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  await enterApp(page);
  const chooser = page.waitForEvent('filechooser');
  await page.getByTestId('empty_bookshelf_import_button').click();
  await (await chooser).setFiles({
    name: '触控分区验收.txt',
    mimeType: 'text/plain',
    buffer: readFileSync(new URL('../../parity/fixtures/readingRoundTrip.txt', import.meta.url)),
  });
  await page.getByRole('button', { name: '继续阅读', exact: true }).click();
  const stage = page.locator('.rd-stage');
  await expect(stage).toContainText('真正从本地 TXT');
  const openTypography = async (): Promise<void> => {
    const more = page.getByRole('button', { name: '更多', exact: true });
    if (!await more.isVisible()) await stage.tap();
    await more.click();
    await page.getByRole('menuitem', { name: '排版设置' }).click();
    await expect(page.getByRole('heading', { name: '阅读排版', exact: true })).toBeVisible();
  };
  const openEditor = async (): Promise<void> => {
    await page.getByRole('button', { name: '自定义触控功能分区' }).click();
    await expect(page.getByRole('dialog', { name: '自定义触控分区' })).toBeVisible();
  };
  const editor = page.getByRole('dialog', { name: '自定义触控分区' });
  const zones = editor.getByTestId(/^tze_zone_\d+$/);
  await openTypography();
  await openEditor();
  await expect(zones).toHaveCount(3);
  await editor.getByRole('button', { name: '添加分区' }).click();
  await expect(zones).toHaveCount(4);
  await page.screenshot({ path: testInfo.outputPath('touch-editor-expanded.png'), animations: 'disabled', timeout: 10_000 });
  await editor.getByRole('button', { name: '保存', exact: true }).click();
  await expect(editor).toBeHidden();

  await openTypography();
  await page.getByRole('button', { name: '上下滚动', exact: true }).click();
  await openEditor();
  await expect(zones).toHaveCount(1);
  await expect(editor.getByText('上下滚动', { exact: true })).toBeVisible();
  await editor.getByRole('button', { name: '取消编辑' }).click();

  await openTypography();
  await page.getByRole('button', { name: '竖排', exact: true }).click();
  await expect(page.getByTestId('rd-vertical-body')).toBeVisible();
  await openEditor();
  await expect(zones).toHaveCount(1);
  await expect(editor.getByText('竖排', { exact: true })).toBeVisible();
  await editor.getByRole('button', { name: '取消编辑' }).click();

  const verticalText = page.frameLocator('[data-testid="rd-vertical-body"]').locator('#reader [data-offset]').first();
  await verticalText.evaluate((element) => {
    const range = element.ownerDocument.createRange();
    range.selectNodeContents(element);
    const selected = element.ownerDocument.getSelection();
    selected?.removeAllRanges();
    selected?.addRange(range);
  });
  await page.getByRole('button', { name: '查词与批注', exact: true }).click({ timeout: 10_000 });
  const selection = page.getByTestId('reader-selection-sheet');
  await expect(selection.getByText('正文选段', { exact: true })).toBeVisible();
  const selectedText = await selection.locator('textarea').first().inputValue();
  await selection.getByRole('button', { name: '查词', exact: true }).click();
  const dictionary = page.getByTestId('reader-dictionary-sheet');
  await expect(dictionary).toBeVisible();
  const query = await dictionary.locator('input').first().inputValue();
  expect(query.trim()).not.toBe('');
  expect(selectedText).toContain(query);
  await dictionary.getByRole('button', { name: '关闭', exact: true }).click();
  await expect(dictionary).toBeHidden();
  await expect(selection).toBeHidden();

  await openTypography();
  await page.getByRole('button', { name: '横排', exact: true }).click();
  await page.getByRole('button', { name: '仿真3D', exact: true }).click();
  await openEditor();
  await expect(zones).toHaveCount(4);
});

test('source management shows real builtins and accepts custom JSON', async ({ page }) => {
  await enterApp(page);
  await page.getByRole('button', { name: '设置', exact: true }).click();
  await page.getByTestId('library_help_entry_card').click();
  await page.getByRole('button', { name: '打开书源管理', exact: true }).click();
  await expect(page.getByText('MangaDex 漫画', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '导入 JSON 书源', exact: true }).click();
  await page.getByRole('button', { name: '粘贴 JSON 配置', exact: true }).click();
  await page.getByRole('textbox', { name: '书源 JSON' }).fill(
    JSON.stringify({
      id: 'acceptance_custom',
      name: '接力验收书源',
      baseUrl: 'https://example.com',
      htmlSearch: {
        url: '/search?q={keyword}',
        listSelector: '@css:li',
        title: '@css:a@text',
        detailUrl: '@css:a@href',
      },
    }),
  );
  await page.getByRole('button', { name: '确定导入', exact: true }).click();
  await expect(page.getByText('接力验收书源', { exact: true })).toBeVisible();
  const toggle = page.getByRole('switch', { name: '接力验收书源 启用开关', exact: true });
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  // 截图只用于留档：WebKit 在长列表页截全屏会等字体 + 合成，e2e 里会把它算成超时。

  // 需要留档时手动跑一次并临时放开这一行（或在 CI 上单独执行）。

  void 0;
});

test('local comic JS is previewed, executed offline and removed', async ({ page }) => {
  await enterApp(page);
  await page.getByRole('button', { name: '书库', exact: true }).click();
  await page.getByTestId('welcome_source_manage_card').click();
  await page.getByRole('button', { name: '导入 JSON 书源', exact: true }).click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: '导入漫画源 JS 文件', exact: true }).click();
  await (await chooser).setFiles([
    {
      name: 'parity-source.js',
      mimeType: 'text/javascript',
      buffer: readFileSync(new URL('../../parity/fixtures/comicSourceOffline.js', import.meta.url)),
    },
    { name: 'invalid.js', mimeType: 'text/javascript', buffer: Buffer.from('class {') },
  ]);
  const preview = page.getByTestId('comic-source-import-sheet');
  await expect(preview.getByRole('checkbox', { name: '对拍漫画书源' })).toBeChecked();
  await expect(preview.getByText('invalid.js', { exact: true })).toBeVisible();
  const installed = page.getByRole('switch', { name: '对拍漫画书源 启用开关', exact: true });
  await expect(installed).toHaveCount(0);
  await preview.getByRole('button', { name: '导入所选（1）', exact: true }).click();
  await expect(preview).toBeHidden();
  await expect(installed).toHaveAttribute('aria-checked', 'true');

  await page.getByRole('button', { name: '返回', exact: true }).click();
  const sourcePicker = page.locator('.lib-search__source');
  await sourcePicker.click();
  await page.getByTestId('multilingual_option').getByRole('switch', { checked: true }).click();
  await page.getByRole('button', { name: /对拍漫画书源/ }).click();
  const query = page.getByRole('textbox', { name: '搜索书名或作者', exact: true });
  await query.fill('离线漫画回归');
  await query.press('Enter');
  await expect(page.getByTestId('library_book_card')).toContainText('离线漫画回归');
  await query.fill('transport');
  await query.press('Enter');
  await expect(page.getByText('本地漫画源目前仅支持离线执行，联网需要原生安全传输', { exact: false }).first()).toBeVisible();

  await sourcePicker.click();
  await page.getByRole('button', { name: '管理书源', exact: true }).click();
  await installed.click();
  await expect(installed).toHaveAttribute('aria-checked', 'false');
  await page.locator('.source-row').filter({ has: installed })
    .getByRole('button', { name: '删除书源', exact: true }).click();
  await expect(installed).toHaveCount(0);
});

test('local JS account signs in and keeps its authenticated badge when source management reopens', async ({ page }) => {
  await enterApp(page);
  await page.getByRole('button', { name: '设置', exact: true }).click();
  await page.getByTestId('library_help_entry_card').click();
  const openSources = page.getByRole('button', { name: '打开书源管理', exact: true });
  await openSources.click();
  await page.getByRole('button', { name: '导入 JSON 书源', exact: true }).click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: '导入漫画源 JS 文件', exact: true }).click();
  await (await chooser).setFiles({
    name: 'account.js', mimeType: 'text/javascript',
    buffer: Buffer.from(`class AccountFixture extends ComicSource {
      name = '登录验收漫画源';
      key = 'ciallo-parity-account';
      version = '1.0.0';
      account = {
        registerWebsite: 'https://example.com/register',
        login: async (name, password) => {
          if (name !== 'reader@example.com' || password !== 'fixture-only') throw new Error('Invalid password');
          return 'ok';
        }
      };
    }`),
  });
  const preview = page.getByTestId('comic-source-import-sheet');
  await preview.getByRole('button', { name: '导入所选（1）', exact: true }).click();
  const toggle = page.getByRole('switch', { name: '登录验收漫画源 启用开关', exact: true });
  const row = page.locator('.source-row').filter({ has: toggle });
  await expect(row.getByText('需登录', { exact: true })).toBeVisible();
  await row.getByRole('button', { name: '登录', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '登录 登录验收漫画源' });
  await expect(dialog.getByRole('button', { name: '没有账号？去注册' })).toBeVisible();
  await dialog.getByLabel('邮箱 / 账号').fill('reader@example.com');
  await dialog.getByLabel('密码', { exact: true }).fill('fixture-only');
  await dialog.getByRole('button', { name: '确认登录', exact: true }).click();
  await expect(row.getByText('已登录', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '返回', exact: true }).click();
  await page.getByTestId('library_help_entry_card').click();
  await openSources.click();
  await expect(row.getByText('已登录', { exact: true })).toBeVisible();
});

test('Xbookcn source settings expose both verification modes and reject incomplete credentials', async ({ page }) => {
  await enterApp(page);
  await page.getByRole('button', { name: '设置', exact: true }).click();
  await page.getByTestId('library_help_entry_card').click();
  await page.getByRole('button', { name: '打开书源管理', exact: true }).click();
  const row = page.locator('.source-row').filter({ has: page.getByRole('switch', { name: '书阁 启用开关', exact: true }) });
  await expect(row.getByText('需验证', { exact: true })).toBeVisible();
  await row.getByRole('button', { name: '验证', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '验证 书阁' });
  const manual = dialog.getByRole('button', { name: '打开站点验证', exact: true });
  await expect(manual).toBeEnabled();
  await dialog.getByRole('button', { name: '粘贴 Cookie', exact: true }).click();
  const validate = dialog.getByRole('button', { name: '校验 Cookie', exact: true });
  await expect(validate).toBeDisabled();
  await dialog.getByLabel('cf_clearance Cookie').fill('invalid-fixture');
  await validate.click();
  await expect(dialog.getByText('Cookie 格式无效，请粘贴完整的 cf_clearance Cookie')).toBeVisible();
  await dialog.getByRole('button', { name: '内置验证', exact: true }).click();
  await expect(manual).toBeVisible();
  await expect(dialog.getByLabel('cf_clearance Cookie')).toHaveCount(0);
});

test('local CBZ opens its real stored pages in the complete comic reader', async ({ page }) => {
  await enterApp(page);
  const chooser = page.waitForEvent('filechooser');
  await page.getByTestId('empty_bookshelf_import_button').click();
  const data = new Uint8Array(64 * 96 * 4);
  for (let pixel = 0; pixel < 64 * 96; pixel++) { data[pixel * 4 + 1] = 170; data[pixel * 4 + 2] = 136; data[pixel * 4 + 3] = 255; }
  const png = encode({ width: 64, height: 96, data, channels: 4, depth: 8 });
  await (await chooser).setFiles({ name: '漫画验收.cbz', mimeType: 'application/vnd.comicbook+zip',
    buffer: Buffer.from(zipSync({ '01.png': png, '02.png': png })) });
  await expect(page.getByText('漫画验收', { exact: true }).first()).toBeVisible();
  // Android 1.6.4 defaults to the 3D shelf; switch to the list to assert the cover card.
  await page.getByRole('button', { name: '切换列表', exact: true }).click();
  await expect(page.locator('.hp-grid')).toBeVisible();
  await expect(page.locator('.hp-book-card__cover-img').first()).toHaveAttribute('src', /^blob:/);
  await page.getByRole('button', { name: '继续阅读', exact: true }).click();
  await expect(page.locator('.comic-core')).toBeVisible();
  const image = page.locator('.comic-engine-layer img').first();
  await expect(image).toBeVisible();
  await expect(image).toHaveAttribute('src', /^blob:/);
  await page.getByRole('button', { name: '下一页', exact: true }).click();
  // Kotlin `ComicReaderChrome.kt` 的页码是 `"$index / $total"`（带空格），移植版照抄；
  // 旧内联 chrome 写的是 `2/2`，这条断言跟着改。
  await expect(page.getByText('2 / 2', { exact: true })).toBeVisible();
  // 截图只用于留档：WebKit 在长列表页截全屏会等字体 + 合成，e2e 里会把它算成超时。

  // 需要留档时手动跑一次并临时放开这一行（或在 CI 上单独执行）。

  void 0;
});

test('local comic God Moment uses the current page and survives reopening without duplication', async ({ page }) => {
  await enterApp(page);
  const chooser = page.waitForEvent('filechooser');
  await page.getByTestId('empty_bookshelf_import_button').click();
  const colored = (red: number, green: number, blue: number): Uint8Array => {
    const pixels = new Uint8Array(64 * 96 * 4);
    for (let offset = 0; offset < pixels.length; offset += 4) pixels.set([red, green, blue, 255], offset);
    return encode({ width: 64, height: 96, data: pixels, channels: 4, depth: 8 });
  };
  const title = '本地漫画神回验收';
  await (await chooser).setFiles({ name: `${title}.cbz`, mimeType: 'application/vnd.comicbook+zip',
    buffer: Buffer.from(zipSync({ '01.png': colored(180, 30, 30), '02.png': colored(30, 180, 30) })) });
  await expect(page.getByText(title, { exact: true }).first()).toBeVisible();
  await page.getByRole('button', { name: '切换列表', exact: true }).click();
  await page.getByRole('button', { name: '继续阅读', exact: true }).click();
  await page.getByRole('button', { name: '下一页', exact: true }).click();
  await expect(page.getByText('2 / 2', { exact: true })).toBeVisible();
  const mark = page.getByRole('button', { name: '标记神回', exact: true });
  await mark.click();
  const create = page.getByRole('dialog', { name: '新建神回' });
  await expect.poll(() => create.locator('.god-sheet__coversec, .god-sheet__section').evaluateAll((cards) => {
    const bounds = cards.map((card) => card.getBoundingClientRect());
    return bounds.length === 4 && bounds.every((rect, index) => index === 0 || bounds[index - 1]!.bottom < rect.top);
  })).toBe(true);
  await expect(create.getByRole('button', { name: '第2页封面', exact: true })).toHaveAttribute('aria-pressed', 'true');
  const selectedPage = create.getByRole('button', { name: '第1页封面', exact: true });
  await selectedPage.click();
  await expect(selectedPage).toHaveAttribute('aria-pressed', 'true');
  await create.getByRole('textbox', { name: '随笔' }).fill('第一次保存的随笔');
  await create.getByRole('button', { name: '添加到神回排行榜', exact: true }).click();
  await expect(create).toBeHidden();
  await expect(page.getByText('2 / 2', { exact: true })).toBeVisible();
  await mark.click();
  const edit = page.getByRole('dialog', { name: '编辑神回' });
  await expect(edit.getByRole('textbox', { name: '随笔' })).toHaveValue('第一次保存的随笔');
  await expect(edit.getByRole('button', { name: '第1页封面', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await edit.getByRole('textbox', { name: '随笔' }).fill('编辑后持久化的随笔');
  await edit.getByRole('button', { name: '保存', exact: true }).click();
  await expect(edit).toBeHidden();

  await page.locator('.comic-core').getByRole('button', { name: '返回', exact: true }).click();
  await page.getByRole('button', { name: '统计', exact: true }).click();
  await page.locator('.god-rank-card').getByRole('button', { name: '查看全部', exact: true }).click();
  await expect(page.getByRole('heading', { name: '神回排行榜' })).toBeVisible();
  await expect(page.locator('.god-topbar .god-count-pill')).toHaveText('1');
  const cover = page.locator('.god-cover__img').first();
  await expect(cover).toHaveAttribute('src', /^blob:/);
  await expect.poll(() => cover.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(900);
  const color = await cover.evaluate((image: HTMLImageElement) => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const context = canvas.getContext('2d')!;
    context.drawImage(image, 450, 600, 1, 1, 0, 0, 1, 1);
    return Array.from(context.getImageData(0, 0, 1, 1).data);
  });
  expect(color[0]!).toBeGreaterThan(color[1]! + 50);
  await expect(page.getByText('编辑后持久化的随笔', { exact: true }).first()).toBeVisible();

  const styleRow = page.locator('.god-style-row');
  await styleRow.click();
  const settings = page.locator('.settings-page');
  await expect(settings).toBeVisible();
  const vinyl = settings.getByRole('button', { name: '唱片架', exact: true });
  await expect(vinyl).toBeInViewport();
  await vinyl.click();
  await expect(vinyl).toHaveAttribute('aria-pressed', 'true');
  const settingsBack = settings.getByRole('button', { name: '返回', exact: true });
  await expect(settingsBack).toBeInViewport();
  await settingsBack.click();
  await expect(page.getByRole('heading', { name: '神回排行榜' })).toBeVisible();
  await expect(styleRow).toContainText('唱片架');
  await page.locator('.god-topbar').getByRole('button', { name: '返回', exact: true }).click();
  await expect(page.locator('.god-rank-card').getByRole('button', { name: '查看全部' })).toBeVisible();
});

test('the library and discover share the unified download center', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('onboarding_skip_button').click({ timeout: 45_000 });
  await page.getByRole('button', { name: '书库', exact: true }).click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByTestId('welcome_import_local_card').click();
  await (await chooser).setFiles([]);
  await page.getByTestId('download_tasks_entry').click();
  const center = page.getByTestId('download_task_panel');
  await expect(center).toContainText('暂无下载任务');
  await center.waitFor({ state: 'visible', timeout: 20_000 });
  await page
    .waitForFunction(
      () => document.getAnimations().every((animation) => animation.playState !== 'running'),
      undefined,
      { timeout: 5_000 },
    )
    .catch(() => undefined);
  await center.getByRole('button', { name: '收起' }).click();
  await expect(center).toBeHidden();
  await page.getByRole('button', { name: '发现', exact: true }).click();
  await page.locator('.discover-download-entry').click();
  // Kotlin `NovelDownloadPanel.kt` L126 原文 —— 此前这条断言锁的是旧端口自造的文案。
  await expect(center).toContainText('任务在后台继续，完成后可在书架阅读。');
  await center.getByRole('button', { name: '收起' }).click();
  await expect(center).toBeHidden();
});
