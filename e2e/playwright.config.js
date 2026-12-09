import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { defineConfig, devices } from '@playwright/test';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, '.env.e2e') });

const dashboardBaseURL = process.env.E2E_BASE_URL_DASHBOARD || 'http://localhost:5173';
const pwaBaseURL = process.env.E2E_BASE_URL_PWA || 'http://localhost:5174';
const apiBaseURL = process.env.E2E_API_BASE_URL || 'http://localhost:5000';

export default defineConfig({
  testDir: '.',
  testMatch: /.*\.spec\.js$/,
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: 1,
  reporter: process.env.CI ? 'dot' : 'list',
  timeout: 120000,
  expect: { timeout: 15000 },
  use: {
    baseURL: dashboardBaseURL,
    trace: 'on-first-retry',
    video: 'on-first-retry',
    screenshot: 'on-first-retry',
  },
  projects: [
    {
      name: 'full-flow',
      use: {
        ...devices['Desktop Chrome'],
        baseURL: dashboardBaseURL,
      },
    },
  ],
  outputDir: 'test-results',
});
