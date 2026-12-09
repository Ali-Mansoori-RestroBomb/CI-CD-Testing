// home.spec.ts — landing + first query path.
//
// Assumes:
//   • finder-pwa dev server  → http://127.0.0.1:5180
//   • Express proxy          → http://127.0.0.1:8000
//   • Sling FastAPI (brain)  → http://127.0.0.1:8080
//
// Run from worktree root:
//   npx playwright test e2e/finder/home.spec.ts --config e2e/finder/playwright.config.ts

import { test, expect } from '@playwright/test';

test.describe('home — landing page', () => {
  test('search input renders with a non-empty placeholder', async ({ page }) => {
    await page.goto('/');
    const input = page.getByTestId('search-input');
    await expect(input).toBeVisible();
    // Cycling placeholder: attribute must exist and not be empty
    const ph = await input.getAttribute('placeholder');
    expect(ph?.trim().length).toBeGreaterThan(0);
  });

  test('at least 4 quick-prompt chips render', async ({ page }) => {
    await page.goto('/');
    const chips = page.getByTestId('quick-prompt');
    await expect(chips.first()).toBeVisible();
    const count = await chips.count();
    expect(count).toBeGreaterThanOrEqual(4);
  });

  test('clicking a quick prompt navigates to /find and shows a rec card (within 15s)', async ({ page }) => {
    await page.goto('/');
    const firstChip = page.getByTestId('quick-prompt').first();
    await expect(firstChip).toBeVisible();
    await firstChip.click();

    // Either URL transitions to /find or rec-card appears
    await expect(async () => {
      const url = page.url();
      const recCard = page.getByTestId('rec-card');
      const onFindRoute = url.includes('/find');
      const cardVisible = await recCard.isVisible().catch(() => false);
      expect(onFindRoute || cardVisible).toBe(true);
    }).toPass({ timeout: 15_000 });

    // Wait for rec card to actually be visible (the AI call may still be loading)
    await expect(page.getByTestId('rec-card')).toBeVisible({ timeout: 15_000 });
  });
});
