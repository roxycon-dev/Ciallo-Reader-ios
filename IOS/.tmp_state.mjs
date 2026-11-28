import { webkit, devices } from '@playwright/test';
const browser = await webkit.launch();
const context = await browser.newContext({ ...devices['iPhone 14 Pro'] });
const page = await context.newPage();
await page.goto('http://127.0.0.1:5173/', { waitUntil: 'networkidle', timeout: 60000 });
await page.waitForTimeout(3500);
const skip = page.getByRole('button', { name: '跳过' });
if (await skip.count() > 0) { await skip.first().click(); await page.waitForTimeout(2500); }
const state = await page.evaluate(async () => {
  const mod = await import('/src/ui/state/appStore.ts');
  const st = mod.useAppStore.getState();
  if (!st.libraryReady) await st.loadLibrary();
  const after = mod.useAppStore.getState();
  return {
    libraryReady: after.libraryReady,
    bookCount: (after.books ?? []).length,
    titles: (after.books ?? []).map((b) => b.title).slice(0, 8),
    bodyText: (document.body.textContent ?? '').slice(0, 260),
  };
});
console.log(JSON.stringify(state, null, 1));
await browser.close();
