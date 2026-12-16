import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: 'tests',
  testMatch: '*.spec.ts',
  timeout: 18000,
  use: { channel: 'chrome', viewport: { width: 1366, height: 768 }, screenshot: 'only-on-failure' },
})
