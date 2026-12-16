import fs from 'node:fs';
import { chromium, defineConfig } from '@playwright/test';

function resolveChromiumUseOptions(): {
  channel?: 'chrome';
  launchOptions?: { executablePath: string };
} {
  const explicitPath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH?.trim();
  if (explicitPath) {
    return { launchOptions: { executablePath: explicitPath } };
  }
  if (fs.existsSync(chromium.executablePath())) {
    return {};
  }
  const systemChromePaths = [
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ];
  if (systemChromePaths.some((candidate) => fs.existsSync(candidate))) {
    return { channel: 'chrome' };
  }
  return {};
}

const chromiumUseOptions = resolveChromiumUseOptions();

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  timeout: 30_000,
  expect: {
    timeout: 10_000,
  },
  reporter: 'list',
  use: {
    browserName: 'chromium',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    ...chromiumUseOptions,
  },
  projects: [
    {
      name: 'desktop',
      testMatch: /(desktop|auth)\.spec\.ts/,
      use: {
        viewport: { width: 1280, height: 800 },
      },
    },
    {
      name: 'mobile',
      testMatch: /mobile\.spec\.ts/,
      use: {
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
      },
    },
  ],
});
