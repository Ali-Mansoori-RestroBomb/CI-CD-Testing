import { test, expect } from '@playwright/test';
import { dashboardBaseURL, pwaBaseURL, apiBaseURL, superadminUsername, superadminPassword } from './helpers/env.js';

test('admin quick-creates a store and the owner signs in on day zero', async ({ browser }) => {
  // Superadmin auth is an httpOnly cookie set by the login response (no token in
  // the body), and a Playwright `request` context does not share cookies with a
  // page — so sign in through the real form in the page's own context.
  const admin = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await admin.goto(`${dashboardBaseURL}/superadmin/login`);
  await admin.getByLabel(/^username$/i).fill(superadminUsername);
  await admin.getByLabel(/^password$/i).fill(superadminPassword);
  await admin.getByRole('button', { name: /^log in$/i }).click();
  await expect(admin).not.toHaveURL(/\/superadmin\/login/, { timeout: 15000 });
  await admin.goto(`${dashboardBaseURL}/superadmin/restaurants/quick`, { waitUntil: 'networkidle' });

  const phone = `9${String(Date.now()).slice(-9)}`;
  await admin.getByLabel(/restaurant name/i).fill(`E2E Quick ${Date.now()}`);
  await admin.getByLabel(/tables/i).fill('3');
  await admin.getByLabel(/owner phone/i).fill(phone);
  await admin.getByRole('button', { name: /create store/i }).click();

  // CredentialsCard: dd.font-mono #0 = login id, #1 = one-time password.
  const pwCell = admin.locator('dd.font-mono').nth(1);
  await expect(pwCell).toBeVisible({ timeout: 15000 });
  const password = (await pwCell.textContent()).trim();
  expect(password).toMatch(/-\d{2}$/);

  const ownerCtx = await browser.newContext();
  const owner = await ownerCtx.newPage();
  await owner.goto(`${dashboardBaseURL}/login?u=${phone}`);
  await owner.locator('#password').fill(password);
  await owner.getByRole('button', { name: /^log in$/i }).click();
  await expect(owner).toHaveURL(/\/set-password/);

  await owner.getByLabel(/^new password/i).fill('e2e-owner-pass-1');
  await owner.getByLabel(/^confirm password/i).fill('e2e-owner-pass-1');
  await owner.getByRole('button', { name: /^save$/i }).click();
  await expect(owner).toHaveURL(/\/onboarding\/menu/);

  await expect(admin.getByText(/owner signed in/i)).toBeVisible({ timeout: 20000 });

  // A diner scanning a table QR on day zero sees "Menu coming soon", not an
  // empty menu shell. The owner's cookie session reads the tables' QR tokens.
  const headers = { Origin: dashboardBaseURL };
  const me = await (await ownerCtx.request.get(`${apiBaseURL}/api/v1/auth/me`, { headers })).json();
  const restaurantId = me.user?.restaurantId;
  expect(restaurantId).toBeTruthy();
  const tablesRes = await ownerCtx.request.get(`${apiBaseURL}/api/v1/restaurants/${restaurantId}/tables`, { headers });
  expect(tablesRes.ok()).toBeTruthy();
  const tablesBody = await tablesRes.json();
  const table = (Array.isArray(tablesBody) ? tablesBody : tablesBody.tables)[0];
  const diner = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await diner.goto(`${pwaBaseURL}/r/${restaurantId}/t/${table.qrToken}`);
  await expect(diner.getByText(/menu coming soon/i)).toBeVisible({ timeout: 20000 });
  await diner.close();

  await ownerCtx.close();
  await admin.close();
});
