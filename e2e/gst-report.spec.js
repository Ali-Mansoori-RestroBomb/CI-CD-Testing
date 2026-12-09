import { test, expect } from '@playwright/test';
import { dashboardBaseURL } from './helpers/env.js';
import { getSuperadminToken } from './helpers/auth.js';
import { createRestaurant, activateRestaurantPlan } from './helpers/api.js';

const OWNER_PASSWORD = 'GstSpecOwner1';

test.describe('GST report download', () => {
  let ownerEmail;
  let restaurantId;

  test.beforeAll(async ({ request }) => {
    const { token: superadminToken } = await getSuperadminToken(request);
    const created = await createRestaurant(request, superadminToken, {
      owner: {
        name: 'GST Owner',
        email: `gst-owner-${Date.now()}@test.com`,
        phone: '9999999998',
        password: OWNER_PASSWORD,
      },
      restaurant: {
        name: `GST Restaurant ${Date.now()}`,
        city: 'Mumbai',
        address: 'GST Test Address',
        gstin: '27AAAPL1234C1Z9',
      },
    });
    restaurantId = created.restaurantId;
    ownerEmail = created.ownerEmail;
    await activateRestaurantPlan(request, superadminToken, restaurantId);
    // No order seeding — happy path verifies page render + download wiring.
    // With no bills, the page shows the empty state and the download buttons
    // are disabled; we assert that contract instead of triggering a download.
  });

  test('owner can navigate to GST report page and see download controls', async ({ page }) => {
    // Log in as owner — same pattern as auth.spec.js.
    await page.goto(`${dashboardBaseURL}/login`);
    await page.getByRole('button', { name: 'Owner' }).click();
    await page.getByLabel(/email/i).fill(ownerEmail);
    await page.getByLabel(/password/i).fill(OWNER_PASSWORD);
    await page.getByRole('button', { name: /log in/i }).click();
    // Owner login lands on /onboarding (not /dashboard) — confirm we're past login.
    await expect(page).toHaveURL(/\/onboarding/);

    // Navigate directly to the GST report (sidebar /reports redirects to /reports/gst).
    await page.goto(`${dashboardBaseURL}/reports/gst`);
    await expect(page).toHaveURL(/\/reports\/gst/);

    // Page header is always rendered.
    await expect(page.getByRole('heading', { name: /GST Report/i })).toBeVisible();

    // Wait until the loading spinner clears (preview block renders or empty state).
    await expect(page.getByText(/Loading…/i)).toBeHidden({ timeout: 15000 });

    // Verify the page rendered: either the populated preview ("Direct Sales") or
    // the empty state. Both are valid happy-path outcomes for a freshly-seeded
    // restaurant; what we care about is that the page loaded and the API
    // responded successfully.
    await expect(
      page.getByText(/Direct Sales|No bills in this period/i)
    ).toBeVisible({ timeout: 15000 });

    // Both download controls should always render (preset is "Last month" by default).
    const csvBtn = page.getByRole('button', { name: /Download CSV/i });
    const pdfBtn = page.getByRole('button', { name: /Download PDF/i });
    await expect(csvBtn).toBeVisible();
    await expect(pdfBtn).toBeVisible();

    const emptyText = page.getByText(/No bills in this period/i);
    const isEmpty = await emptyText.isVisible().catch(() => false);

    if (!isEmpty) {
      // If the period has bills, trigger a real CSV download and assert filename.
      const downloadPromise = page.waitForEvent('download');
      await csvBtn.click();
      const download = await downloadPromise;
      expect(download.suggestedFilename()).toMatch(/^gst-report-.*\.csv$/);
    } else {
      // Empty state: download buttons are disabled per ReportsGstPage's
      // `downloadDisabled = loading || empty || noGstin || !!error` rule.
      await expect(csvBtn).toBeDisabled();
      await expect(pdfBtn).toBeDisabled();
    }
  });
});
