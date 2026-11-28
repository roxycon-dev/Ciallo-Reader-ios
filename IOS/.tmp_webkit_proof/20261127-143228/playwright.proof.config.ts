import { defineConfig } from '@playwright/test';

/**
 * Throwaway proof config: same WebKit project settings as playwright.config.ts,
 * but no webServer (the temp build is already served on 4783) and retries 0 so a
 * single run is decisive. Nothing outside .tmp_webkit_proof is touched.
 */
const ROOT = 'C:/Users/GuanXingRen/Downloads/novel-reader (1)/IOS';

export default defineConfig({
  testDir: `${ROOT}/tests/e2e`,
  timeout: 60_000,
  workers: 1,
  retries: 0,
  expect: { timeout: 10_000 },
  reporter: [['list']],
  outputDir: `${ROOT}/.tmp_webkit_proof/20261127-143228/results`,
  use: {
    baseURL: 'http://127.0.0.1:4783',
    trace: 'off',
    video: 'off',
    screenshot: 'off',
    viewport: { width: 393, height: 852 },
  },
  projects: [
    {
      name: 'iphone-14-pro-webkit',
      use: {
        browserName: 'webkit',
        viewport: { width: 393, height: 852 },
        deviceScaleFactor: 1.5,
        isMobile: true,
        hasTouch: true,
      },
    },
  ],
});
