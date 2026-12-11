import { test, expect } from '@playwright/test';

const SWIGGY_RES_ID = process.env.E2E_SWIGGY_RES_ID;
const SUPERADMIN_USERNAME = process.env.SUPERADMIN_USERNAME || 'superadmin';
const SUPERADMIN_PASSWORD = process.env.SUPERADMIN_PASSWORD;
const API = process.env.E2E_API_BASE_URL || 'http://localhost:5000/api/v1';

test.describe('Dyno aggregator smoke (token-in-path contract)', () => {
  test.skip(!SWIGGY_RES_ID, 'E2E_SWIGGY_RES_ID not set — skipping aggregator smoke');
  test.skip(!SUPERADMIN_PASSWORD, 'SUPERADMIN_PASSWORD not set — skipping aggregator smoke');

  test('inbound order via Dyno webhook lands in our DB', async ({ request }) => {
    // 1. Superadmin login to get JWT
    const loginRes = await request.post(`${API}/superadmin/login`, {
      data: { username: SUPERADMIN_USERNAME, password: SUPERADMIN_PASSWORD },
    });
    expect(loginRes.ok()).toBeTruthy();
    const { token: jwt } = await loginRes.json();

    // 2. Find a test restaurant
    const restListRes = await request.get(`${API}/superadmin/restaurants?limit=1`, {
      headers: { Authorization: `Bearer ${jwt}` },
    });
    const { items: restaurants } = await restListRes.json();
    const restaurantId = restaurants[0]?._id;
    test.skip(!restaurantId, 'no test restaurant available');

    // 3. Rotate the Dyno token to get a fresh URL
    const rotateRes = await request.post(
      `${API}/superadmin/restaurants/${restaurantId}/aggregator/dyno/token/rotate`,
      { headers: { Authorization: `Bearer ${jwt}` } }
    );
    expect(rotateRes.ok()).toBeTruthy();
    const { tokenUrl } = await rotateRes.json();
    expect(tokenUrl).toMatch(/\/dyno\/[A-Za-z0-9_-]+\/orders$/);

    // 4. Push a Swiggy order via the webhook (no signature header required)
    const orderRes = await request.post(tokenUrl, {
      data: {
        orders: [
          {
            vendor: 'Swiggy',
            orderId: 'E2E-SW-' + Date.now(),
            resId: SWIGGY_RES_ID,
            status: 'NEW',
            data: {
              order_id: 'E2E-SW-' + Date.now(),
              customer: { name: 'E2E Test', phone: '0000000000', address: 'Test addr' },
              items: [{ item_id: 'i1', name: 'E2E Test Item', quantity: 1, unit_price: 100, modifiers: [] }],
              subtotal: 100, delivery_charge: 20, total: 120,
            },
          },
        ],
      },
    });
    expect(orderRes.ok()).toBeTruthy();
    const body = await orderRes.json();
    expect(body[0].status).toBe(200);
    expect(body[0].message).toMatch(/Inserted Successfully/);
  });
});
