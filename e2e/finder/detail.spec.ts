// detail.spec.ts — restaurant detail page + vibe-tag flow.
//
// Assumes:
//   • finder-pwa dev server  → http://127.0.0.1:5180
//   • Express proxy          → http://127.0.0.1:8000
//   • Sling FastAPI (brain)  → http://127.0.0.1:8080
//
// Run from worktree root:
//   npx playwright test e2e/finder/detail.spec.ts --config e2e/finder/playwright.config.ts

import { test, expect } from '@playwright/test';

test.describe('detail — restaurant page + tag flow', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await page.getByTestId('quick-prompt').first().click();
    // Wait for rec card
    await expect(page.getByTestId('rec-card')).toBeVisible({ timeout: 15_000 });
  });

  test('clicking "i\'m going" navigates to /r/<slug>', async ({ page }) => {
    await page.getByTestId('rec-card').getByRole('button', { name: /i'm going/i }).click();
    await expect(page).toHaveURL(/\/r\/[^/]+/, { timeout: 8_000 });
  });

  test('detail page renders the restaurant name <h1>', async ({ page }) => {
    await page.getByTestId('rec-card').getByRole('button', { name: /i'm going/i }).click();
    await expect(page).toHaveURL(/\/r\/[^/]+/, { timeout: 8_000 });
    // RestaurantRoute renders the name in h1 once data loads
    await expect(page.locator('h1')).toBeVisible({ timeout: 8_000 });
    const name = await page.locator('h1').innerText();
    expect(name.trim().length).toBeGreaterThan(0);
  });

  test('"i went here · tag it →" opens the vibe-tag grid', async ({ page }) => {
    await page.getByTestId('rec-card').getByRole('button', { name: /i'm going/i }).click();
    await expect(page).toHaveURL(/\/r\/[^/]+/, { timeout: 8_000 });
    await expect(page.locator('h1')).toBeVisible({ timeout: 8_000 });

    // The CTA on the detail page
    await page.getByRole('button', { name: /i went here/i }).click();
    // 8 vibe-tag stickers should now be visible
    await expect(page.getByTestId('vibe-tag').first()).toBeVisible();
    const count = await page.getByTestId('vibe-tag').count();
    expect(count).toBe(8);
  });

  test('selecting a vibe tag and submitting shows the celebration sticker', async ({ page }) => {
    await page.getByTestId('rec-card').getByRole('button', { name: /i'm going/i }).click();
    await expect(page).toHaveURL(/\/r\/[^/]+/, { timeout: 8_000 });
    await expect(page.locator('h1')).toBeVisible({ timeout: 8_000 });

    await page.getByRole('button', { name: /i went here/i }).click();
    await expect(page.getByTestId('vibe-tag').first()).toBeVisible();

    // Click first tag (date_night_win)
    await page.getByTestId('vibe-tag').first().click();
    // Submit
    await page.getByRole('button', { name: /tag it/i }).click();

    // Celebration sticker: "✓ tagged · +1 to score"
    await expect(page.locator('text=tagged · +1 to score')).toBeVisible({ timeout: 10_000 });
  });
});
