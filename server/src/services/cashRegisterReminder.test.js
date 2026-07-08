/**
 * cashRegisterReminder.service — open/close drawer reminder logic.
 *
 * Run:
 *   cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod \
 *   node --test --test-timeout=60000 src/services/cashRegisterReminder.test.js
 */
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

import { decideCashRegisterReminders } from './cashRegisterReminder.service.js';

describe('decideCashRegisterReminders (pure)', () => {
  const base = {
    remindersEnabled: true,
    hasOpenDrawer: false,
    drawerOpenDay: null,
    isOpen: true,
    hoursConfigured: true,
    businessDay: '2026-07-07',
    lastOpenDay: null,
    lastCloseDay: null,
  };

  test('disabled → nothing', () => {
    assert.deepEqual(
      decideCashRegisterReminders({ ...base, remindersEnabled: false, hasOpenDrawer: true, drawerOpenDay: '2026-07-05' }),
      { open: false, close: false }
    );
  });

  test('OPEN: open now, hours set, no drawer, not reminded → open', () => {
    assert.deepEqual(decideCashRegisterReminders(base), { open: true, close: false });
  });

  test('OPEN suppressed when hours not configured (activity trigger handles it)', () => {
    assert.deepEqual(decideCashRegisterReminders({ ...base, hoursConfigured: false }), { open: false, close: false });
  });

  test('OPEN suppressed when already reminded today', () => {
    assert.deepEqual(decideCashRegisterReminders({ ...base, lastOpenDay: '2026-07-07' }), { open: false, close: false });
  });

  test('OPEN suppressed when the outlet is closed right now', () => {
    assert.deepEqual(decideCashRegisterReminders({ ...base, isOpen: false }), { open: false, close: false });
  });

  test('CLOSE: drawer open, closed now (hours set), not reminded → close', () => {
    assert.deepEqual(
      decideCashRegisterReminders({ ...base, hasOpenDrawer: true, drawerOpenDay: '2026-07-07', isOpen: false }),
      { open: false, close: true }
    );
  });

  test('CLOSE: drawer left open past its business day (rollover) → close even without hours', () => {
    assert.deepEqual(
      decideCashRegisterReminders({
        ...base, hasOpenDrawer: true, drawerOpenDay: '2026-07-05', isOpen: true, hoursConfigured: false,
      }),
      { open: false, close: true }
    );
  });

  test('CLOSE suppressed while still open on the same business day', () => {
    assert.deepEqual(
      decideCashRegisterReminders({ ...base, hasOpenDrawer: true, drawerOpenDay: '2026-07-07', isOpen: true }),
      { open: false, close: false }
    );
  });

  test('CLOSE suppressed when already reminded today', () => {
    assert.deepEqual(
      decideCashRegisterReminders({ ...base, hasOpenDrawer: true, drawerOpenDay: '2026-07-05', lastCloseDay: '2026-07-07' }),
      { open: false, close: false }
    );
  });
});

describe('cashRegisterReminder integration', () => {
  let mongoServer, Restaurant, ShiftReport, runCashRegisterReminderSweep, notifyRegisterClosedOnOrder;

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    ShiftReport = (await import('../models/ShiftReport.js')).default;
    ({ runCashRegisterReminderSweep, notifyRegisterClosedOnOrder } = await import('./cashRegisterReminder.service.js'));
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await Promise.all([Restaurant.deleteMany({}), ShiftReport.deleteMany({})]);
  });

  const mkRestaurant = (overrides = {}) => Restaurant.create({
    name: 'Register Cafe',
    slug: 'reg-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
    orderType: 'dine_in',
    owner: { name: 'O', email: 'o' + Math.random().toString(36).slice(2) + '@x.com', phone: '0000000000', passwordHash: 'h' },
    plan: { tier: 'starter', isActive: true, featureOverrides: { shiftReports: true } },
    settings: { timezone: 'Asia/Kolkata' },
    ...overrides,
  });

  test('sweep sends a CLOSE reminder for a drawer left open past its business day and records the day', async () => {
    const r = await mkRestaurant();
    await ShiftReport.create({
      restaurantId: r._id,
      status: 'open',
      shiftDate: new Date(Date.now() - 2 * 24 * 3600 * 1000),
      openedAt: new Date(Date.now() - 2 * 24 * 3600 * 1000), // opened 2 days ago
    });

    const sent = await runCashRegisterReminderSweep(null, new Date());
    assert.ok(sent >= 1, 'at least one reminder sent');

    const after = await Restaurant.findById(r._id).lean();
    assert.ok(after.cashRegisterReminderState?.lastCloseDay, 'lastCloseDay recorded');

    // Idempotent within the same day: a second sweep sends nothing more.
    const sent2 = await runCashRegisterReminderSweep(null, new Date());
    assert.equal(sent2, 0, 'no duplicate reminder the same day');
  });

  test('sweep skips outlets with reminders disabled', async () => {
    const r = await mkRestaurant({ settings: { timezone: 'Asia/Kolkata', cashRegister: { remindersEnabled: false } } });
    await ShiftReport.create({
      restaurantId: r._id, status: 'open',
      shiftDate: new Date(Date.now() - 2 * 24 * 3600 * 1000),
      openedAt: new Date(Date.now() - 2 * 24 * 3600 * 1000),
    });
    const sent = await runCashRegisterReminderSweep(null, new Date());
    assert.equal(sent, 0);
  });

  test('order trigger records an OPEN reminder when no drawer is open', async () => {
    const r = await mkRestaurant();
    await notifyRegisterClosedOnOrder(null, r._id);
    const after = await Restaurant.findById(r._id).lean();
    assert.ok(after.cashRegisterReminderState?.lastOpenDay, 'lastOpenDay recorded on first order without a drawer');
  });

  test('order trigger is a no-op when a drawer is already open', async () => {
    const r = await mkRestaurant();
    await ShiftReport.create({ restaurantId: r._id, status: 'open', shiftDate: new Date(), openedAt: new Date() });
    await notifyRegisterClosedOnOrder(null, r._id);
    const after = await Restaurant.findById(r._id).lean();
    assert.equal(after.cashRegisterReminderState?.lastOpenDay ?? null, null, 'no open reminder when register already open');
  });
});
