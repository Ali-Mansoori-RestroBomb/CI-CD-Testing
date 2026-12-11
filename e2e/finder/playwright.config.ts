// playwright.config.ts — finder e2e suite (self-contained, no conflict with parent e2e/).
//
// Three services must be running before executing these tests:
//   finder-pwa dev server  → http://127.0.0.1:5180  (cd finder-pwa && npm run dev)
//   Express proxy          → http://127.0.0.1:8000  (cd server && npm run dev)
//   Sling FastAPI (brain)  → http://127.0.0.1:8080  (cd sling-agentic-module && uvicorn …)
//
// Run: npx playwright test e2e/finder/ --config e2e/finder/playwright.config.ts

import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  testMatch: /.*\.spec\.ts$/,
  timeout: 30_000,
  fullyParallel: false,
  retries: 0,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: 'http://127.0.0.1:5180',
    headless: true,
    viewport: { width: 390, height: 844 }, // iPhone 14 — PWA target
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'mobile', use: { browserName: 'chromium' } },
  ],
  outputDir: '../test-results/finder',
});
