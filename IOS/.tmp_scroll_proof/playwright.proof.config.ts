import { defineConfig } from '@playwright/test';

/**
 * Throwaway config for the 120ms exit-race acceptance.
 *
 * Same WebKit project settings as playwright.config.ts, but:
 *   - no webServer (the isolated .tmp_scroll_proof/<ts>/dist build is already
 *     served on 4791 by scripts/serve-web.mjs),
 *   - retries 0 so a single run is decisive,
 *   - testMatch pinned to the one spec so nothing else can run.
 * Nothing outside .tmp_scroll_proof is touched.
 */
const ROOT = 'C:/Users/GuanXingRen/Downloads/novel-reader (1)/IOS';
const TS = process.env.PROOF_TS ?? '.';

export default defineConfig({
  testDir: `${ROOT}/tests/e2e`,
  testMatch: 'novel-scroll-resume.spec.ts',
  timeout: 180_000,
  workers: 1,
  retries: 0,
  expect: { timeout: 10_000 },
  reporter: [['list']],
  outputDir: `${ROOT}/.tmp_scroll_proof/${TS}/results`,
  use: {
    baseURL: 'http://127.0.0.1:4791',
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
