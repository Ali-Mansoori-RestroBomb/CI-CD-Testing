// me.spec.ts — score / taste-profile page basics.
//
// Assumes:
//   • finder-pwa dev server  → http://127.0.0.1:5180
//   • (no backend call needed — score is read from localStorage)
//
// Run from worktree root:
//   npx playwright test e2e/finder/me.spec.ts --config e2e/finder/playwright.config.ts

import { test, expect } from '@playwright/test';

test.describe('/me — score page', () => {
  test.beforeEach(async ({ page }) => {
    // Fresh context → score = 0, no tags. Navigate directly.
    await page.goto('/me');
  });

  test('score hero renders a numeric score and "points" label', async ({ page }) => {
    // Score: large display number
    const score = page.locator('.display.tight').first();
    await expect(score).toBeVisible();
    // "points" label in acid color
    await expect(page.locator('text=points')).toBeVisible();
  });

  test('3 stat tiles (tags / shares / returns) render', async ({ page }) => {
    // Each Stat tile has a mono uppercase label
    await expect(page.locator('text=tags')).toBeVisible();
    await expect(page.locator('text=shares')).toBeVisible();
    await expect(page.locator('text=returns')).toBeVisible();
  });

  test('empty-state copy renders when score is 0', async ({ page }) => {
    // Empty state: "tag your first spot."
    await expect(page.locator('text=tag your')).toBeVisible();
    // CTA back to discover
    await expect(page.getByRole('link', { name: /find a place/i })).toBeVisible();
  });

  test('"save my profile" placeholder CTA is present and disabled', async ({ page }) => {
    const saveBtn = page.getByRole('button', { name: /save my profile/i });
    await expect(saveBtn).toBeVisible();
    await expect(saveBtn).toBeDisabled();
  });
});
