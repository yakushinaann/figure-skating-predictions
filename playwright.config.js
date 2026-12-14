import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './test/smoke',
  timeout: 480_000,
  expect: { timeout: 15_000 },
  workers: 1,
  retries: 0,
  reporter: 'list',
  preserveOutput: 'never',
  use: {
    baseURL: 'https://figure-skating-predictions.onrender.com',
    browserName: 'chromium',
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
    trace: 'off',
    screenshot: 'off',
    video: 'off',
  },
});
