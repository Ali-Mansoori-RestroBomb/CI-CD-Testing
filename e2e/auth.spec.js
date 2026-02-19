import { test, expect } from '@playwright/test';
import { dashboardBaseURL } from './helpers/env.js';
import { getSuperadminToken, getOwnerToken } from './helpers/auth.js';
import {
  createRestaurant,
  activateRestaurantPlan,
  createStaff,
} from './helpers/api.js';

const OWNER_PASSWORD = 'AuthSpecOwner1';
const MANAGER_EMAIL = 'auth-manager@test.com';
const MANAGER_PASSWORD = 'AuthManager1';
const KITCHEN_EMAIL = 'auth-kitchen@test.com';
const KITCHEN_PASSWORD = 'AuthKitchen1';
const CASHIER_EMAIL = 'auth-cashier@test.com';
const CASHIER_PASSWORD = 'AuthCashier1';

test.describe('Auth and role redirects', () => {
  let ownerEmail;
  let restaurantId;

  test.beforeAll(async ({ request }) => {
    const { token: superadminToken } = await getSuperadminToken(request);
    const created = await createRestaurant(request, superadminToken, {
      owner: {
        name: 'Auth Owner',
        email: `auth-owner-${Date.now()}@test.com`,
        phone: '9999999999',
        password: OWNER_PASSWORD,
      },
      restaurant: {
        name: `Auth Restaurant ${Date.now()}`,
        city: 'Mumbai',
        address: 'Auth Address',
      },
    });
    restaurantId = created.restaurantId;
    ownerEmail = created.ownerEmail;
    await activateRestaurantPlan(request, superadminToken, restaurantId);

    const { token: ownerToken } = await getOwnerToken(
      request,
      ownerEmail,
      OWNER_PASSWORD
    );
    await createStaff(request, ownerToken, restaurantId, {
      email: MANAGER_EMAIL,
      password: MANAGER_PASSWORD,
      role: 'manager',
    });
    await createStaff(request, ownerToken, restaurantId, {
      email: KITCHEN_EMAIL,
      password: KITCHEN_PASSWORD,
      role: 'kitchen',
    });
    await createStaff(request, ownerToken, restaurantId, {
      email: CASHIER_EMAIL,
      password: CASHIER_PASSWORD,
      role: 'cashier',
    });
  });

  test('Owner login redirects to /onboarding', async ({ page }) => {
    await page.goto(`${dashboardBaseURL}/login`);
    await page.getByRole('button', { name: 'Owner' }).click();
    await page.getByLabel(/email/i).fill(ownerEmail);
    await page.getByLabel(/password/i).fill(OWNER_PASSWORD);
    await page.getByRole('button', { name: /log in/i }).click();
    await expect(page).toHaveURL(/\/onboarding/);
  });

  test('Manager login redirects to /dashboard', async ({ page }) => {
    await page.goto(`${dashboardBaseURL}/login`);
    await page.getByRole('button', { name: 'Manager' }).click();
    await page.getByLabel(/email/i).fill(MANAGER_EMAIL);
    await page.getByLabel(/password/i).fill(MANAGER_PASSWORD);
    await page.getByRole('button', { name: /log in/i }).click();
    await expect(page).toHaveURL(/\/dashboard/);
  });

  test('Kitchen login redirects to /kitchen', async ({ page }) => {
    await page.goto(`${dashboardBaseURL}/login`);
    await page.getByRole('button', { name: 'Kitchen' }).click();
    await page.getByLabel(/email/i).fill(KITCHEN_EMAIL);
    await page.getByLabel(/password/i).fill(KITCHEN_PASSWORD);
    await page.getByRole('button', { name: /log in/i }).click();
    await expect(page).toHaveURL(/\/kitchen/);
  });

  test('Cashier login redirects to /tables', async ({ page }) => {
    await page.goto(`${dashboardBaseURL}/login`);
    await page.getByRole('button', { name: 'Cashier' }).click();
    await page.getByLabel(/email/i).fill(CASHIER_EMAIL);
    await page.getByLabel(/password/i).fill(CASHIER_PASSWORD);
    await page.getByRole('button', { name: /log in/i }).click();
    await expect(page).toHaveURL(/\/tables/);
  });
});
