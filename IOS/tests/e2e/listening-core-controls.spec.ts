import { expect, test } from '@playwright/test';

// Windows Playwright WebKit cannot decode blob audio reliably. Only the synthesis endpoint
// and Audio element are controlled here. This is a UI/control test, not an audible playback test.
function installClipClock(): void {
  const stats = { starts: [] as number[], stops: [] as number[], active: 0 };
  Object.assign(window, { __clipClock: stats });
  class ClipClock extends EventTarget {
    src = '';
    preload = '';
    paused = true;
    ended = false;
    duration = 90;
    private position = 0;
    private since = 0;
    get currentTime(): number {
      return this.position + (this.paused ? 0 : (performance.now() - this.since) / 1000);
    }
    set currentTime(value: number) {
      this.position = value;
      this.since = performance.now();
    }
    load(): void {
      if (!this.src) return;
      if (!this.src.startsWith('blob:')) throw new Error('Expected an app-created blob URL');
      queueMicrotask(() => this.dispatchEvent(new Event('loadedmetadata')));
    }
    async play(): Promise<void> {
      if (!this.paused) return;
      stats.starts.push(this.position);
      stats.active++;
      this.paused = false;
      this.since = performance.now();
    }
    pause(): void {
      if (this.paused) return;
      this.position = this.currentTime;
      this.paused = true;
      stats.stops.push(this.position);
      stats.active--;
      this.dispatchEvent(new Event('pause'));
    }
    removeAttribute(name: string): void {
      if (name === 'src') this.src = '';
    }
  }
  Object.assign(window, { Audio: ClipClock });
}

test('listening core: import TXT, play, change paragraph, pause, resume and stop', async ({ page }, info) => {
  test.setTimeout(150_000);
  const origin = new URL(String(info.project.use.baseURL)).origin;
  if (!['localhost', '127.0.0.1'].includes(new URL(origin).hostname)) throw new Error('Local preview only');
  const endpoint = origin + '/v1/audio/speech';
  const requests: string[] = [];
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route(/^https?:\/\//, async route => {
    const request = route.request();
    if (request.url() === endpoint && request.method() === 'POST') {
      requests.push((request.postDataJSON() as { input: string }).input);
      const frame = Buffer.alloc(417);
      frame.set([0xff, 0xfb, 0x90, 0x64]);
      return route.fulfill({ status: 200, contentType: 'audio/mpeg', body: Buffer.concat(Array(12).fill(frame)) });
    }
    if (new URL(request.url()).origin === origin) return route.continue();
    return route.fulfill({ status: 503, headers: { 'access-control-allow-origin': '*' }, body: '' });
  });
  await page.addInitScript(installClipClock);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const clock = () => page.evaluate(() => (window as unknown as {
    __clipClock: { starts: number[]; stops: number[]; active: number };
  }).__clipClock);
  const photo = (name: string) => page.screenshot({ path: info.outputPath(name + '.png'), animations: 'disabled' });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const title = '山间听书手记';
  const paragraphs = Array.from({ length: 36 }, (_, i) => '山间第' + (i + 1) + '段，溪水沿石阶流向云雾中的山谷。');
  await page.goto('/');
  await expect(page.getByTestId('onboarding_screen')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('onboarding_skip_button').click();
  const empty = page.getByTestId('empty_bookshelf_import_button');
  await expect(empty).toBeVisible({ timeout: 20_000 });
  const chooser = page.waitForEvent('filechooser');
  await empty.click();
  await (await chooser).setFiles({
    name: title + '.txt', mimeType: 'text/plain', buffer: Buffer.from('第一章 山谷\n' + paragraphs.join('\n')),
  });
  await button('切换列表').click();
  const card = page.locator('.hp-book-card').filter({ hasText: title });
  await expect(card).toBeVisible({ timeout: 25_000 });
  await photo('01-imported');
  await card.click();
  const stage = page.locator('.rd-stage');
  await expect(stage).toContainText('山间第1段', { timeout: 25_000 });
  if (!(await button('听书').isVisible())) await stage.tap();
  await button('听书').click();
  const panel = page.getByTestId('reader-listening-panel');
  const control = (name: string) => panel.getByRole('button', { name, exact: true });
  await panel.getByRole('button', { name: '播放设置' }).click();
  await control('自定义语音').click();
  await control('配置自定义语音').click();
  await panel.locator('input[type="url"]').fill(endpoint);
  await panel.locator('.rlp-custom input[type="text"]').first().fill('tts-1');
  await panel.locator('.rlp-custom input[type="text"]').last().fill('alloy');
  await control('保存').click();
  await expect(panel.locator('.rlp-custom')).toBeHidden();
  await panel.getByRole('button', { name: '收起播放设置' }).click();
  const status = panel.locator('.rlp__status');
  const progress = panel.locator('.rlp__progress-text');
  await control('播放').click();
  await expect(status).toHaveText('朗读中');
  await expect.poll(async () => (await clock()).active).toBe(1);
  const initial = await progress.innerText();
  await photo('02-playing');
  await control('下一段').click();
  await expect(progress).not.toHaveText(initial);
  await expect.poll(async () => (await clock()).starts.length).toBe(2);
  const advanced = await progress.innerText();
  const spoken = stage.locator('[data-listening="spoken"]').first();
  await expect(spoken).toBeVisible();
  expect(requests.some(input => input.includes('山间第'))).toBe(true);
  await photo('03-next');
  await control('暂停').click();
  await expect(control('继续听书')).toBeEnabled();
  await expect(status).toHaveText('可续听');
  const paused = await clock();
  expect(paused.active).toBe(0);
  expect(paused.stops[1]).toBeGreaterThan(0);
  await photo('04-paused');
  await control('继续听书').click();
  await expect(status).toHaveText('朗读中');
  await expect(progress).toHaveText(advanced);
  const resumed = await clock();
  expect(resumed.active).toBe(1);
  expect(resumed.starts).toHaveLength(3);
  expect(Math.abs(resumed.starts[2]! - paused.stops[1]!)).toBeLessThan(0.05);
  await photo('05-resumed');
  await control('停止听书').click();
  await expect(control('播放')).toBeEnabled();
  await expect(control('停止听书')).toBeDisabled();
  await expect(stage.locator('[data-listening="spoken"]')).toHaveCount(0);
  await expect(panel.locator('.rlp__error')).toHaveCount(0);
  await photo('06-stopped');
  const stopped = await clock();
  expect(stopped.active).toBe(0);
  expect(stopped.starts).toHaveLength(3);
  expect(errors).toEqual([]);
  console.log(JSON.stringify({ initial, advanced, requests: requests.length, stopped, errors }));
});
