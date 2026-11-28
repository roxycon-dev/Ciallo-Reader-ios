import { defineConfig } from '@playwright/test';

const ROOT = 'C:/Users/GuanXingRen/Downloads/novel-reader (1)/IOS';

export default defineConfig({
  testDir: `${ROOT}/.tmp_webkit_proof/20261127-143228/probe`,
  timeout: 90_000,
  workers: 1,
  retries: 0,
  expect: { timeout: 10_000 },
  reporter: [['list']],
  outputDir: `${ROOT}/.tmp_webkit_proof/20261127-143228/probe-results`,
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
