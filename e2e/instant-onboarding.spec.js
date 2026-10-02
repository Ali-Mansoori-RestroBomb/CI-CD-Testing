import { test, expect } from '@playwright/test';
import { dashboardBaseURL } from './helpers/env.js';
import { getSuperadminToken } from './helpers/auth.js';

test('admin quick-creates a store and the owner signs in on day zero', async ({ browser, request }) => {
  const { token, user } = await getSuperadminToken(request);
  expect(token).toBeTruthy();

  const admin = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await admin.goto(`${dashboardBaseURL}/superadmin/login`);
  await admin.evaluate(
    ({ token: t, user: u }) => {
      localStorage.setItem('tableos-auth', JSON.stringify({ token: t, user: u }));
    },
    { token, user }
  );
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

  await ownerCtx.close();
  await admin.close();
});
