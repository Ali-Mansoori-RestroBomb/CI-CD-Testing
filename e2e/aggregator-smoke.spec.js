import { test, expect, request as pwRequest } from '@playwright/test';
import crypto from 'node:crypto';

const WEBHOOK_SECRET = process.env.DYNO_WEBHOOK_SECRET || 'test-secret';
const API = process.env.E2E_API_BASE_URL;
const DASHBOARD = process.env.E2E_BASE_URL_DASHBOARD;
const SWIGGY_RES_ID = process.env.E2E_SWIGGY_RES_ID;
const SWIGGY_ITEM_ID = process.env.E2E_SWIGGY_ITEM_ID;

function signBody(obj) {
  const body = JSON.stringify(obj);
  const sig = crypto.createHmac('sha256', WEBHOOK_SECRET).update(body).digest('hex');
  return { body, sig };
}

// Requires a seeded restaurant with aggregatorSync=on, Dyno connected to
// E2E_SWIGGY_RES_ID, a menu item mapped to E2E_SWIGGY_ITEM_ID, and the
// owner already logged in on the dashboard session being tested.
test('webhook → dashboard ring modal → accept', async ({ page }) => {
  test.skip(
    !SWIGGY_RES_ID || !SWIGGY_ITEM_ID,
    'E2E_SWIGGY_RES_ID + E2E_SWIGGY_ITEM_ID required; skipping aggregator smoke.'
  );

  await page.goto(`${DASHBOARD}/dashboard`);

  const request = await pwRequest.newContext();
  const orderId = `E2E-${Date.now()}`;
  const payload = {
    orders: [{
      vendor: 'swiggy',
      orderId,
      resId: SWIGGY_RES_ID,
      status: 'new',
      data: {
        order_id: orderId,
        customer: { name: 'E2E Customer', phone: '+911111111111', address: 'Test' },
        items: [{ item_id: SWIGGY_ITEM_ID, name: 'Test Item', quantity: 1, unit_price: 100 }],
        subtotal: 100, delivery_charge: 20, total: 120,
      },
    }],
  };

  const { body, sig } = signBody(payload);
  const r = await request.post(`${API}/api/v1/webhooks/aggregator/dyno`, {
    headers: { 'X-Dyno-Signature': `sha256=${sig}`, 'Content-Type': 'application/json' },
    data: body,
  });
  expect(r.status()).toBe(200);

  await expect(page.locator('text=/E2E Customer/')).toBeVisible({ timeout: 10_000 });
  await page.locator('text=Accept').click();
  await expect(page.locator('text=/E2E Customer/')).toBeHidden({ timeout: 5_000 });
});
