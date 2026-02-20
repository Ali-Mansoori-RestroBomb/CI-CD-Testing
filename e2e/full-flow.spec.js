import { test, expect } from '@playwright/test';
import { dashboardBaseURL, pwaBaseURL } from './helpers/env.js';
import { getSuperadminToken, getOwnerToken } from './helpers/auth.js';
import { createRestaurant, getTables } from './helpers/api.js';

const OWNER_PASSWORD = 'E2EOwnerPass1';
const MANAGER_EMAIL = 'e2e-manager@test.com';
const MANAGER_PASSWORD = 'E2EManagerPass1';
const KITCHEN_EMAIL = 'e2e-kitchen@test.com';
const KITCHEN_PASSWORD = 'E2EKitchenPass1';

test('Full E2E: Super Admin -> Owner -> Customer PWA -> Kitchen -> Session close', async ({
  page,
  request,
}) => {
  let restaurantId;
  let ownerEmail;
  let tableToken;
  let orderNumber;
  const restaurantName = `E2E Restaurant ${Date.now()}`;

  // --- Phase 1: Super Admin (login via API so credentials match server seed; inject token into dashboard) ---
  const { token: superadminToken, user: superadminUser } = await getSuperadminToken(request);
  expect(superadminToken).toBeTruthy();

  await page.goto(`${dashboardBaseURL}/superadmin/login`);
  await page.evaluate(
    ({ token, user }) => {
      localStorage.setItem('tableos-auth', JSON.stringify({ token, user }));
    },
    { token: superadminToken, user: superadminUser }
  );
  await page.goto(`${dashboardBaseURL}/superadmin/restaurants`, { waitUntil: 'networkidle' });
  await expect(page.getByRole('heading', { name: /restaurants/i })).toBeVisible({ timeout: 15000 });

  const created = await createRestaurant(request, superadminToken, {
    owner: {
      name: 'E2E Owner',
      email: `e2e-owner-${Date.now()}@test.com`,
      phone: '9999999999',
      password: OWNER_PASSWORD,
    },
    restaurant: { name: restaurantName, city: 'Mumbai', address: 'E2E Address' },
  });
  restaurantId = created.restaurantId;
  ownerEmail = created.ownerEmail;

  await page.reload({ waitUntil: 'networkidle' });
  const row = page.getByRole('row').filter({ hasText: restaurantName });
  await expect(row).toBeVisible({ timeout: 10000 });
  await row.getByRole('button', { name: 'Activate plan' }).click();
  await page.getByRole('button', { name: 'Activate', exact: true }).click();
  await expect(row.getByRole('button', { name: 'Edit plan' })).toBeVisible({ timeout: 5000 });

  // --- Phase 2: Owner (tables, menu, staff) ---
  await page.goto(`${dashboardBaseURL}/login`);
  await page.getByRole('button', { name: 'Owner' }).click();
  await page.getByLabel(/email/i).fill(ownerEmail);
  await page.getByLabel(/password/i).fill(OWNER_PASSWORD);
  await page.getByRole('button', { name: /log in/i }).click();
  await expect(page).toHaveURL(/\/onboarding/);
  await expect(page.getByRole('button', { name: 'Save and continue' })).toBeVisible({ timeout: 15000 });

  await page.getByLabel(/restaurant name/i).fill('E2E Restaurant');
  await page.getByRole('button', { name: 'Save and continue' }).click();
  await page.getByLabel(/how many tables do you have/i).fill('1');
  await page.getByRole('button', { name: 'Add tables' }).click();
  await expect(page.getByText(/Table 1/)).toBeVisible({ timeout: 5000 });

  await page.goto(`${dashboardBaseURL}/menu`);
  await page.getByRole('button', { name: 'Add item' }).click();
  await page.getByLabel('Category').fill('Main');
  await page.getByLabel('Name').fill('E2E Dish');
  await page.getByRole('spinbutton', { name: /price/i }).fill('99');
  await page.getByRole('button', { name: 'Add' }).click();
  await expect(page.getByText('E2E Dish')).toBeVisible({ timeout: 5000 });

  const { token: ownerToken } = await getOwnerToken(request, ownerEmail, OWNER_PASSWORD);
  const tables = await getTables(request, ownerToken, restaurantId);
  expect(tables.length).toBeGreaterThanOrEqual(1);
  tableToken = tables[0].qrToken;
  expect(tableToken).toBeTruthy();

  await page.goto(`${dashboardBaseURL}/staff`);
  await page.getByRole('button', { name: 'Add staff' }).click();
  await page.getByLabel('Email').fill(MANAGER_EMAIL);
  await page.getByLabel('Password').fill(MANAGER_PASSWORD);
  await page.getByRole('button', { name: 'Add' }).click();
  await expect(page.getByText(MANAGER_EMAIL)).toBeVisible({ timeout: 5000 });

  await page.goto(`${dashboardBaseURL}/login`);
  await page.getByRole('button', { name: 'Manager' }).click();
  await page.getByLabel(/email/i).fill(MANAGER_EMAIL);
  await page.getByLabel(/password/i).fill(MANAGER_PASSWORD);
  await page.getByRole('button', { name: /log in/i }).click();
  await expect(page).toHaveURL(/\/dashboard/);
  await page.goto(`${dashboardBaseURL}/staff`);
  await page.getByRole('button', { name: 'Add staff' }).click();
  await page.getByLabel('Email').fill(KITCHEN_EMAIL);
  await page.getByLabel('Password').fill(KITCHEN_PASSWORD);
  await page.locator('form').filter({ hasText: 'New staff member' }).locator('select').selectOption('kitchen');
  await page.getByRole('button', { name: 'Add' }).click();
  await expect(page.getByText(KITCHEN_EMAIL)).toBeVisible({ timeout: 5000 });

  // --- Phase 3: Customer PWA places order ---
  const pwaPage = await page.context().newPage();
  // Match menu API response regardless of host/port (PWA may use different E2E_API_BASE_URL)
  const menuResponsePromise = pwaPage.waitForResponse(
    (resp) => resp.url().includes('/public/restaurants/') && resp.url().includes('/menu') && resp.status() === 200,
    { timeout: 20000 }
  );
  await pwaPage.goto(`${pwaBaseURL}/r/${restaurantId}/t/${tableToken}`);
  await menuResponsePromise;
  await pwaPage.waitForLoadState('networkidle');

  // Step 1: Dismiss "Who's dining?" popup (always shown after scan)
  await expect(pwaPage.getByRole('button', { name: 'Skip' })).toBeVisible({ timeout: 10000 });
  await pwaPage.getByRole('button', { name: 'Skip' }).click();

  // Step 2: If Growth plan, "What's your vibe?" (mood) is shown — skip to reach menu
  const moodSkipBtn = pwaPage.getByRole('button', { name: /skip, show me everything/i });
  await moodSkipBtn.click({ timeout: 5000 }).catch(() => {});

  // Step 3: Wait for menu and E2E Dish, add to cart
  const dishLocator = pwaPage.getByText('E2E Dish').first();
  await dishLocator.scrollIntoViewIfNeeded();
  await expect(dishLocator).toBeVisible({ timeout: 15000 });
  await pwaPage.getByRole('button', { name: /add/i }).first().click();
  // Step 4: Go to Cart tab and place order (Place order button is only on Cart page)
  await pwaPage.getByRole('link', { name: 'Cart' }).click();
  await expect(pwaPage.getByRole('button', { name: /place order/i })).toBeVisible({ timeout: 5000 });
  await pwaPage.getByRole('button', { name: /place order/i }).click();
  await expect(pwaPage.getByText(/ORD-/)).toBeVisible({ timeout: 15000 });
  const orderText = await pwaPage.getByText(/ORD-\d+/).first().textContent();
  const match = orderText.match(/ORD-\d+/);
  if (match) orderNumber = match[0];
  expect(orderNumber).toBeTruthy();

  // --- Phase 4: Kitchen sees order and updates status ---
  await page.goto(`${dashboardBaseURL}/login`);
  await page.getByRole('button', { name: 'Kitchen' }).click();
  await page.getByLabel(/email/i).fill(KITCHEN_EMAIL);
  await page.getByLabel(/password/i).fill(KITCHEN_PASSWORD);
  await page.getByRole('button', { name: /log in/i }).click();
  await expect(page).toHaveURL(/\/kitchen/);

  await expect(page.getByText(orderNumber)).toBeVisible({ timeout: 15000 });
  await page.getByRole('button', { name: /preparing/i }).first().click();
  await page.getByRole('button', { name: /ready/i }).first().click();

  // --- Phase 5: Customer PWA sees status update (socket or polling) ---
  await expect(
    pwaPage.getByText(/ready|served|preparing|received/i).first()
  ).toBeVisible({ timeout: 15000 });

  // --- Phase 6: Owner closes session ---
  await page.goto(`${dashboardBaseURL}/login`);
  await page.getByRole('button', { name: 'Owner' }).click();
  await page.getByLabel(/email/i).fill(ownerEmail);
  await page.getByLabel(/password/i).fill(OWNER_PASSWORD);
  await page.getByRole('button', { name: /log in/i }).click();
  await page.goto(`${dashboardBaseURL}/tables`);
  await expect(page.getByText('Table 1')).toBeVisible({ timeout: 5000 });
  await page.getByRole('button', { name: /close session/i }).first().click();
  await expect(page.getByText(/session closed|table is free/i)).toBeVisible({ timeout: 5000 });

  // --- Customer sees goodbye (socket session:closed; do not reload or a new session would start) ---
  await expect(
    pwaPage.getByText(/Goodbye|Scan again to order/i).first()
  ).toBeVisible({ timeout: 15000 });

  await pwaPage.close();
});
