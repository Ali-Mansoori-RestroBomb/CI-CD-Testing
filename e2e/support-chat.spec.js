import { test, expect } from '@playwright/test';
import { dashboardBaseURL, superadminUsername, superadminPassword } from './helpers/env.js';
import { getSuperadminToken } from './helpers/auth.js';
import { createRestaurant, activateRestaurantPlan } from './helpers/api.js';

// Needs a running stack (server, dashboard) with `node src/scripts/migrate-support-messages.js`
// already run, and a superadmin that is root or holds `support_chat` (the seeded root
// admin does). Credentials come from E2E_SUPERADMIN_* like the other specs; the test
// skips, with a reason, when the superadmin cannot sign in against the API.
const OWNER_PASSWORD = 'SupportChatOwner1';

test('owner chats with a support admin from first message to rating', async ({ browser, request }) => {
  let adminToken;
  try {
    ({ token: adminToken } = await getSuperadminToken(request));
  } catch (err) {
    test.skip(true, `Support chat e2e needs a reachable API and a support_chat/root superadmin (set E2E_SUPERADMIN_USERNAME / E2E_SUPERADMIN_PASSWORD): ${err.message}`);
  }

  const stamp = Date.now();
  const { restaurantId, ownerEmail } = await createRestaurant(request, adminToken, {
    owner: { name: 'Chat Owner', email: `chat-owner-${stamp}@test.com`, phone: '9999999999', password: OWNER_PASSWORD },
    restaurant: { name: `E2E Support ${stamp}`, city: 'Mumbai', address: 'Chat Address' },
  });
  await activateRestaurantPlan(request, adminToken, restaurantId);

  // Two contexts: the superadmin session is an httpOnly cookie, so each principal signs in through its own form.
  const adminCtx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const admin = await adminCtx.newPage();
  await admin.goto(`${dashboardBaseURL}/superadmin/login`);
  await admin.getByLabel(/^username$/i).fill(superadminUsername);
  await admin.getByLabel(/^password$/i).fill(superadminPassword);
  await admin.getByRole('button', { name: /^log in$/i }).click();
  await expect(admin).not.toHaveURL(/\/superadmin\/login/, { timeout: 15000 });
  await admin.goto(`${dashboardBaseURL}/superadmin/support-chat`);

  const ownerCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const owner = await ownerCtx.newPage();
  await owner.goto(`${dashboardBaseURL}/login`);
  await owner.locator('#identity').fill(ownerEmail);
  await owner.locator('#password').fill(OWNER_PASSWORD);
  await owner.getByRole('button', { name: /^log in$/i }).click();
  // Landing depends on onboarding state (dashboard or onboarding); either way, signed in.
  await expect(owner).not.toHaveURL(/\/login/, { timeout: 15000 });
  await owner.goto(`${dashboardBaseURL}/dashboard`);

  // 1. Owner opens Help and sends the first message.
  const first = `E2E printer issue ${stamp}`;
  await owner.getByRole('button', { name: 'Help' }).click();
  await owner.getByPlaceholder('Type your question…').fill(first);
  await owner.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(owner.getByText(/Someone from the team will join/)).toBeVisible({ timeout: 15000 });

  // 2. The pool row appears on the admin desk without a reload. Found by the message
  //    preview (unique per run); the row also carries the restaurant name.
  const row = admin.locator('[data-row]').filter({ hasText: first });
  await expect(row).toBeVisible({ timeout: 10000 });
  await expect(row.getByTestId('pool-name')).toHaveText(`E2E Support ${stamp}`);

  // 3. Claim: the owner sees "<name> from RestroBomb joined".
  await row.getByRole('button', { name: 'Claim' }).click();
  await expect(owner.getByText(/from RestroBomb joined$/)).toBeVisible({ timeout: 10000 });

  // 4. Admin replies, owner sees it; owner answers, admin sees it. Admin actions are
  //    scoped to the thread: earlier runs' chats stay in My chats with their previews.
  const thread = admin.getByRole('region', { name: 'Thread' });
  await thread.getByLabel('Reply').fill('Can you restart the agent?');
  await thread.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(owner.getByText('Can you restart the agent?')).toBeVisible({ timeout: 10000 });
  const answer = `Done ${stamp}`;
  await owner.getByPlaceholder('Type your question…').fill(answer);
  await owner.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(thread.getByText(answer, { exact: true })).toBeVisible({ timeout: 10000 });

  // 5. Contact is revealed only on click and arrives as a tel: link.
  await thread.getByRole('button', { name: 'Show contact' }).click();
  await expect(thread.locator('a[href^="tel:"]').first()).toBeVisible({ timeout: 10000 });

  // 6. Resolve; the owner is asked to rate, rates five stars, and is thanked.
  await thread.getByRole('button', { name: 'Resolve', exact: true }).click();
  await expect(owner.getByText(/Still need help\?/)).toBeVisible({ timeout: 10000 });
  await owner.getByRole('button', { name: 'Rate 5 stars' }).click();
  await expect(owner.getByText(/Thanks for the feedback/)).toBeVisible({ timeout: 10000 });

  await ownerCtx.close();
  await adminCtx.close();
});
