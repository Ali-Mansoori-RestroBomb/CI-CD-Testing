/**
 * notificationPush.test.js
 *
 * Verifies that createNotification fires web push on genuinely-new docs
 * and does NOT fire on dedupe hits.
 *
 * Run: cd server && npx vitest run src/services/__tests__/notificationPush.test.js
 * (vitest.config.js auto-detects MONGOMS_SYSTEM_BINARY on Apple Silicon)
 */

import { vi, describe, test, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';

// Mock push.service.js BEFORE importing notification.service.js so the
// module under test receives the mock when it imports sendPushToStaffByRole.
vi.mock('../push.service.js', () => ({
  sendPushToStaffByRole: vi.fn().mockResolvedValue(undefined),
}));

import { createNotification } from '../notification.service.js';
import { sendPushToStaffByRole } from '../push.service.js';
import Notification from '../../models/Notification.js';

// ---------------------------------------------------------------------------
// Mongo lifecycle
// ---------------------------------------------------------------------------

let mongo;
beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
});
afterAll(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});
beforeEach(async () => {
  vi.clearAllMocks();
  await Notification.deleteMany({});
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const RID = new mongoose.Types.ObjectId();
const IID = new mongoose.Types.ObjectId(); // ingredient id used as refId

/** Flush fire-and-forget microtasks so the push mock is called before assertions. */
async function flushAsync() {
  await new Promise((r) => setImmediate(r));
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('createNotification → web push centralization', () => {
  test('low_stock: new notification fires push to owner+manager with title and deepLink url', async () => {
    await createNotification(null, {
      restaurantId: RID,
      type: 'low_stock',
      title: 'Low stock: Rice',
      body: 'Rice is below par level',
      severity: 'warning',
      refType: 'ingredient',
      refId: IID,
      deepLink: '/inventory/ingredients',
    });

    await flushAsync();

    expect(sendPushToStaffByRole).toHaveBeenCalledOnce();
    const [rid, roles, payload] = sendPushToStaffByRole.mock.calls[0];
    expect(String(rid)).toBe(String(RID));
    expect(roles).toEqual(expect.arrayContaining(['owner', 'manager']));
    expect(roles).not.toContain('kitchen'); // low_stock is owner+manager only
    expect(payload.title).toBe('Low stock: Rice');
    expect(payload.url).toContain('/inventory/ingredients');
    expect(payload.tag).toBe('low_stock');
  });

  test('dedupe: second createNotification call with same open refId does NOT push again', async () => {
    const opts = {
      restaurantId: RID,
      type: 'low_stock',
      title: 'Low stock: Rice',
      body: '',
      refType: 'ingredient',
      refId: IID,
      deepLink: '/inventory/ingredients',
    };

    // First call — genuinely new → should push
    await createNotification(null, opts);
    await flushAsync();
    expect(sendPushToStaffByRole).toHaveBeenCalledOnce();

    vi.clearAllMocks();

    // Second call — dedupe hit (existing open notification) → must NOT push
    await createNotification(null, opts);
    await flushAsync();
    expect(sendPushToStaffByRole).not.toHaveBeenCalled();
  });

  test('bill_asked: fires push to owner + manager + floor roles', async () => {
    await createNotification(null, {
      restaurantId: RID,
      type: 'bill_asked',
      title: 'Bill requested — Table 4',
      body: '',
      severity: 'high',
      deepLink: '/orders',
    });
    await flushAsync();

    expect(sendPushToStaffByRole).toHaveBeenCalledOnce();
    const [, roles] = sendPushToStaffByRole.mock.calls[0];
    expect(roles).toEqual(expect.arrayContaining(['owner', 'manager', 'captain', 'supervisor', 'cashier']));
    expect(roles).toContain('owner'); // owner must receive bill/waiter alerts too
  });

  test('pwa_order: fires push to all-staff roles', async () => {
    const OID = new mongoose.Types.ObjectId();
    await createNotification(null, {
      restaurantId: RID,
      type: 'pwa_order',
      title: 'New PWA order',
      body: 'ORD-0001 — Table 3',
      severity: 'high',
      refType: 'order',
      refId: OID,
      deepLink: `/orders?focus=${OID}`,
    });
    await flushAsync();

    expect(sendPushToStaffByRole).toHaveBeenCalledOnce();
    const [, roles] = sendPushToStaffByRole.mock.calls[0];
    expect(roles).toEqual(expect.arrayContaining(['owner', 'manager', 'kitchen', 'cashier']));
  });

  test('expiring_stock: fires push to owner+manager', async () => {
    await createNotification(null, {
      restaurantId: RID,
      type: 'expiring_stock',
      title: 'Expiring soon: Paneer',
      body: '',
      deepLink: '/inventory/ingredients',
    });
    await flushAsync();

    expect(sendPushToStaffByRole).toHaveBeenCalledOnce();
    const [, roles] = sendPushToStaffByRole.mock.calls[0];
    expect(roles).toEqual(expect.arrayContaining(['owner', 'manager']));
  });

  test('deepLink without protocol gets DASHBOARD_BASE_URL prepended in push url', async () => {
    await createNotification(null, {
      restaurantId: RID,
      type: 'low_stock',
      title: 'Low stock: Onion',
      body: '',
      refType: 'ingredient',
      refId: new mongoose.Types.ObjectId(),
      deepLink: '/inventory/alerts',
    });
    await flushAsync();

    const [, , payload] = sendPushToStaffByRole.mock.calls[0];
    // url must be absolute (starts with http or https)
    expect(payload.url).toMatch(/^https?:\/\//);
    expect(payload.url).toContain('/inventory/alerts');
  });
});
