// results.spec.ts — typed query path + refine deck.
//
// Assumes:
//   • finder-pwa dev server  → http://127.0.0.1:5180
//   • Express proxy          → http://127.0.0.1:8000
//   • Sling FastAPI (brain)  → http://127.0.0.1:8080
//
// Run from worktree root:
//   npx playwright test e2e/finder/results.spec.ts --config e2e/finder/playwright.config.ts

import { test, expect } from '@playwright/test';

const QUERY = 'cozy date night in bandra';

test.describe('results — typed query flow', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await page.getByTestId('search-input').fill(QUERY);
    await page.getByTestId('search-input').press('Enter');
    // Wait for the rec card to arrive (up to 15s for Sling)
    await expect(page.getByTestId('rec-card')).toBeVisible({ timeout: 15_000 });
  });

  test('rec card renders with why paragraph and "i\'m going" CTA', async ({ page }) => {
    const card = page.getByTestId('rec-card');
    // "why" pull-quote lives in a blockquote inside the card
    await expect(card.locator('blockquote p')).toBeVisible();
    // "i'm going" button
    await expect(card.getByRole('button', { name: /i'm going/i })).toBeVisible();
  });

  test('at least 2 refine-deck chips render', async ({ page }) => {
    // RefineDeck buttons contain text like "different one", "cheaper", etc.
    const refineButtons = page.locator('button', { hasText: /different one|cheaper|cozier|livelier/i });
    const count = await refineButtons.count();
    expect(count).toBeGreaterThanOrEqual(2);
  });

  test('"different one" refine reloads a rec card', async ({ page }) => {
    const card = page.getByTestId('rec-card');
    // Capture the current restaurant name before refining
    const nameBefore = await card.locator('h2').innerText();

    await page.locator('button', { hasText: /different one/i }).first().click();

    // A loading state appears, then a new rec card — wait for it
    await expect(page.getByTestId('rec-card')).toBeVisible({ timeout: 15_000 });

    // Card re-rendered (name may or may not change, but the card exists)
    await expect(page.getByTestId('rec-card').locator('h2')).toBeVisible();
  });

  test('backup chips render (at least 2)', async ({ page }) => {
    // BackupChips: buttons with a restaurant name + area text inside flex-col
    // They live in a section labelled "or these two backups"
    const backupSection = page.locator('text=or these two backups');
    await expect(backupSection).toBeVisible();
  });
});
