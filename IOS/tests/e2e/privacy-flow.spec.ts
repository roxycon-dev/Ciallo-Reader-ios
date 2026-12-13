import { expect, test, type Page } from '@playwright/test';

// The privacy suite must not depend on the optional remote catalog or its CORS policy.
test.beforeEach(async ({ page }) => {
  await page.route('https://raw.githubusercontent.com/venera-app/venera-configs/main/index.json', (route) =>
    route.fulfill({ json: [], headers: { 'Access-Control-Allow-Origin': '*' } }),
  );
});

/** Entrance animations move the card; Playwright refuses clicks on unstable boxes. */
async function settleEntrances(page: Page): Promise<void> {
  await page
    .waitForFunction(
      () => document.getAnimations().every((animation) => animation.playState !== 'running'),
      undefined,
      { timeout: 5_000 },
    )
    .catch(() => undefined);
}

async function enterPin(page: Page, pin: string): Promise<void> {
  const panel = page.locator('.privacy-windows-pin-card');
  await panel.waitFor({ state: 'visible', timeout: 20_000 });
  await settleEntrances(page);
  for (const digit of pin) {
    await panel.getByRole('button', { name: digit, exact: true }).click({ timeout: 25_000 });
    // Each key re-renders the dots row; let that commit land before the next tap.
    await page.waitForTimeout(80);
  }
}
test('privacy setup, wrong-PIN rejection, change and disable use the persisted verifier', async ({ page }) => {
  test.setTimeout(150_000);
  const errors: string[] = []; page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/'); await page.getByTestId('onboarding_skip_button').click({ timeout: 30_000 });
  await page.getByRole('button', { name: '设置', exact: true }).click();
  await page.getByRole('switch', { name: '隐私模式', exact: true }).click();
  await expect(page.locator('.privacy-windows-pin-title')).toHaveText('设置隐私密码'); await enterPin(page, '123456');
  await expect(page.locator('.privacy-windows-pin-title')).toHaveText('再次输入以确认'); await enterPin(page, '123456');
  const manage = page.locator('.privacy-windows-manage-card'); await expect(manage).toBeVisible();
  await manage.getByRole('button', { name: '完成', exact: true }).click();
  await page.getByRole('button', { name: '管理', exact: true }).click(); await enterPin(page, '654321');
  await expect(page.locator('.privacy-windows-pin-error-slot')).toContainText('密码错误'); await enterPin(page, '123456'); await expect(manage).toBeVisible();
  await manage.getByRole('button', { name: '修改密码', exact: true }).click(); await enterPin(page, '123456');
  await expect(page.locator('.privacy-windows-pin-title')).toHaveText('输入新密码'); await enterPin(page, '654321');
  await expect(page.locator('.privacy-windows-pin-title')).toHaveText('再次输入以确认'); await enterPin(page, '654321'); await expect(manage).toBeVisible();
  await manage.getByRole('button', { name: '关闭隐私模式', exact: true }).click(); await enterPin(page, '123456');
  await expect(page.locator('.privacy-windows-pin-error-slot')).toContainText('密码错误'); await enterPin(page, '654321');
  await expect(page.getByRole('switch', { name: '隐私模式', exact: true })).toHaveAttribute('aria-checked', 'false');
  await expect(page.locator('.privacy-windows-pin-card')).toHaveCount(0); expect(errors).toEqual([]);
});

test('a protected shelf stays hidden and category management requires its real PIN', async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto('/'); await page.getByTestId('onboarding_skip_button').click({ timeout: 45_000 });
  const chooser = page.waitForEvent('filechooser'); await page.getByTestId('empty_bookshelf_import_button').click();
  await (await chooser).setFiles({ name: '受保护的书.txt', mimeType: 'text/plain', buffer: Buffer.from('第一章 正文\n这段内容应受到分类密码保护。') });
  await expect(page.getByText('受保护的书', { exact: true }).first()).toBeVisible();
  await page.getByRole('button', { name: '设置', exact: true }).click(); await page.getByRole('switch', { name: '隐私模式', exact: true }).click();
  await enterPin(page, '123456'); await expect(page.locator('.privacy-windows-pin-title')).toHaveText('再次输入以确认'); await enterPin(page, '123456');
  const manage = page.locator('.privacy-windows-manage-card'), protection = manage.getByRole('switch', { name: '保护分类 默认', exact: true });
  await protection.click();
  await expect(protection).toHaveAttribute('aria-checked', 'true');
  // Merely having the management window open does not authorize permanent removal.
  const challenge = page.getByRole('dialog', { name: '输入隐私密码以取消保护', exact: true });
  await protection.click();
  await expect(challenge).toBeVisible();
  await enterPin(page, '654321');
  await expect(challenge.locator('.privacy-windows-pin-error-slot')).toContainText('密码错误');
  await challenge.getByRole('button', { name: '关闭面板' }).click();
  await expect(protection).toHaveAttribute('aria-checked', 'true');
  await manage.getByRole('button', { name: '完成', exact: true }).click();
  await page.getByRole('button', { name: '书架', exact: true }).click(); await expect(page.getByText('受保护的书', { exact: true })).toHaveCount(0);
  const category = page.getByRole('button', { name: '分类 默认，已选中', exact: true });
  const longPress = async (): Promise<void> => {
    await expect(category).toBeVisible();
    const rect = await category.boundingBox(); expect(rect).not.toBeNull();
    await page.mouse.move(rect!.x + rect!.width / 2, rect!.y + rect!.height / 2);
    await page.mouse.down(); await page.waitForTimeout(700); await page.mouse.up();
  };
  await longPress();
  await expect(page.locator('.privacy-windows-pin-card')).toBeVisible(); await expect(page.getByRole('dialog', { name: '默认', exact: true })).toHaveCount(0);
  await enterPin(page, '654321'); await expect(page.locator('.privacy-windows-pin-error-slot')).toContainText('密码错误');
  await expect(page.getByText('受保护的书', { exact: true })).toHaveCount(0); await enterPin(page, '123456');
  await expect(page.getByText('受保护的书', { exact: true }).first()).toBeVisible();
  // Reading grant is temporary. Long-press management must require a fresh PIN.
  await longPress();
  const shelfSwitch = page.getByRole('switch', { name: '密码保护', exact: true });
  await expect(shelfSwitch).toHaveAttribute('aria-checked', 'true');
  await shelfSwitch.click();
  await expect(challenge).toBeVisible();
  await enterPin(page, '654321');
  await expect(challenge.locator('.privacy-windows-pin-error-slot')).toContainText('密码错误');
  await enterPin(page, '123456');
  await expect(shelfSwitch).toHaveAttribute('aria-checked', 'false');
  await shelfSwitch.click();
  await expect(shelfSwitch).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByText('受保护的书', { exact: true })).toHaveCount(0);
});
