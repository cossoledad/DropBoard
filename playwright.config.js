import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './test',
  testMatch: 'ui.spec.js',
  use: {
    baseURL: 'http://127.0.0.1:3789', screenshot: 'only-on-failure',
    ...(process.env.WEBKIT ? { browserName: 'webkit' } : { channel: process.env.BROWSER_CHANNEL || 'chrome' })
  },
  webServer: {
    command: 'node test/start.js',
    url: 'http://127.0.0.1:3789/b/desk',
    timeout: 15000
  }
})
