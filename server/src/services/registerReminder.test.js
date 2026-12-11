import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

/**
 * Task 12: the evening register-pending reminder reads v2 data on v2 outlets
 * (gated by `flags.dailyRegisterV2`, keyed by `dueIngredients`/`DailyStockV2`)
 * and leaves the legacy path (plan-gated, keyed by legacy `DailyStock`)
 * unchanged on outlets that have not cut over.
 */

let mongod;
let Restaurant, DailyStock, DailyStockV2, IngredientV2;
let sendRegisterReminders;

before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined },
  });
  await mongoose.connect(mongod.getUri(), { dbName: 'registerReminderTest' });
  Restaurant = (await import('../models/Restaurant.js')).default;
  DailyStock = (await import('../models/DailyStock.js')).default;
  DailyStockV2 = (await import('../models/v2/DailyStock.js')).default;
  IngredientV2 = (await import('../models/v2/Ingredient.js')).default;
  ({ sendRegisterReminders } = await import('./cron.service.js'));
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => {
  await Promise.all([
    Restaurant.deleteMany({}),
    DailyStock.deleteMany({}),
    DailyStockV2.deleteMany({}),
    IngredientV2.deleteMany({}),
  ]);
});

function ownerFixture(phone = '9999999999') {
  return {
    name: 'Owner',
    email: `owner-${Date.now()}-${Math.random()}@example.com`,
    phone,
    passwordHash: 'x',
  };
}

async function legacyOutlet(overrides = {}) {
  return Restaurant.create({
    name: 'Legacy outlet',
    owner: ownerFixture(),
    plan: { tier: 'growth', isActive: true },
    ...overrides,
  });
}

async function v2Outlet({ dailyRegisterV2 = true, timezone = 'Asia/Kolkata', plan } = {}) {
  return Restaurant.create({
    name: 'V2 outlet',
    owner: ownerFixture(),
    flags: { inventoryV2: true, dailyRegisterV2 },
    settings: { timezone },
    ...(plan ? { plan } : {}),
  });
}

function spySend() {
  const calls = [];
  const send = async (phone, text) => { calls.push({ phone, text }); };
  return { send, calls };
}

describe('sendRegisterReminders', () => {
  it('legacy outlet with no submitted legacy register — sent (existing behaviour)', async () => {
    const rest = await legacyOutlet();
    const { send, calls } = spySend();

    await sendRegisterReminders(new Date(), { send });

    assert.equal(calls.length, 1);
    assert.equal(calls[0].phone, rest.owner.phone);
  });

  it('legacy outlet with a submitted register for today — not sent', async () => {
    const rest = await legacyOutlet();
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    await DailyStock.create({ restaurantId: rest._id, date: today, status: 'submitted' });
    const { send, calls } = spySend();

    await sendRegisterReminders(new Date(), { send });

    assert.equal(calls.length, 0);
  });

  it('v2 outlet is excluded from the legacy branch even though it would match the legacy plan gate', async () => {
    // A v2 outlet on a qualifying plan, with dailyRegisterV2 off (so the v2
    // branch is also silent) and no leftover legacy DailyStock submitted for
    // today: if the legacy branch were NOT excluding v2 outlets, its plan gate
    // alone would fire a reminder here. It must not.
    const rest = await v2Outlet({ dailyRegisterV2: false, plan: { tier: 'growth', isActive: true } });
    const { send, calls } = spySend();

    await sendRegisterReminders(new Date(), { send });

    assert.equal(calls.length, 0, 'v2 outlet never notified via the legacy branch');
  });

  it('v2 outlet, dailyRegisterV2 true, one ingredient due, no submitted register — sent', async () => {
    const rest = await v2Outlet();
    await IngredientV2.create({
      restaurantId: rest._id,
      name: 'Beans',
      unit: 'kg',
      stock: 5,
      isActive: true,
      countCadence: 'weekly',
      lastCountedAt: null, // never counted => due
    });
    const { send, calls } = spySend();

    await sendRegisterReminders(new Date(), { send });

    assert.equal(calls.length, 1);
    assert.equal(calls[0].phone, rest.owner.phone);
  });

  it('v2 outlet: submitted register for the outlet-local date — not sent', async () => {
    const rest = await v2Outlet();
    await IngredientV2.create({
      restaurantId: rest._id,
      name: 'Beans',
      unit: 'kg',
      stock: 5,
      isActive: true,
      countCadence: 'weekly',
      lastCountedAt: null,
    });
    const now = new Date();
    const ymd = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
    }).format(now);
    const [y, m, d] = ymd.split('-').map(Number);
    await DailyStockV2.create({
      restaurantId: rest._id,
      date: new Date(Date.UTC(y, m - 1, d)),
      status: 'submitted',
    });
    const { send, calls } = spySend();

    await sendRegisterReminders(now, { send });

    assert.equal(calls.length, 0);
  });

  it('v2 outlet: nothing due — not sent', async () => {
    const rest = await v2Outlet();
    await IngredientV2.create({
      restaurantId: rest._id,
      name: 'Beans',
      unit: 'kg',
      stock: 5,
      isActive: true,
      countCadence: 'weekly',
      lastCountedAt: new Date(), // just counted, not due for another week
    });
    const { send, calls } = spySend();

    await sendRegisterReminders(new Date(), { send });

    assert.equal(calls.length, 0);
  });

  it('v2 outlet: dailyRegisterV2 false — not sent even with something due', async () => {
    const rest = await v2Outlet({ dailyRegisterV2: false });
    await IngredientV2.create({
      restaurantId: rest._id,
      name: 'Beans',
      unit: 'kg',
      stock: 5,
      isActive: true,
      countCadence: 'weekly',
      lastCountedAt: null,
    });
    const { send, calls } = spySend();

    await sendRegisterReminders(new Date(), { send });

    assert.equal(calls.length, 0);
  });

  it('mixed fleet: legacy outlet and due v2 outlet both notify, independently', async () => {
    const legacy = await legacyOutlet();
    const v2 = await v2Outlet();
    await IngredientV2.create({
      restaurantId: v2._id,
      name: 'Beans',
      unit: 'kg',
      stock: 5,
      isActive: true,
      countCadence: 'weekly',
      lastCountedAt: null,
    });
    const { send, calls } = spySend();

    await sendRegisterReminders(new Date(), { send });

    const phones = calls.map((c) => c.phone).sort();
    assert.deepEqual(phones, [legacy.owner.phone, v2.owner.phone].sort());
  });

  it('one outlet failing a lookup does not stop reminders for the rest of the fleet', async () => {
    // M2: the failure must come from a LOOKUP inside the per-outlet try, not
    // from `send` — the inner try/catch around `send` already swallows a
    // throw there, so a `send`-throwing test never reaches the outer
    // per-outlet catch this test exists to exercise. An invalid IANA zone
    // makes `ymdInTZ`'s Intl.DateTimeFormat construction throw instead.
    const legacy = await legacyOutlet();
    const brokenV2 = await v2Outlet({ timezone: 'Not/AZone' });
    const healthyV2 = await v2Outlet();
    await IngredientV2.create({
      restaurantId: brokenV2._id,
      name: 'Beans',
      unit: 'kg',
      stock: 5,
      isActive: true,
      countCadence: 'weekly',
      lastCountedAt: null, // due, so the v2 branch reaches ymdInTZ before erroring
    });
    await IngredientV2.create({
      restaurantId: healthyV2._id,
      name: 'Flour',
      unit: 'kg',
      stock: 5,
      isActive: true,
      countCadence: 'weekly',
      lastCountedAt: null,
    });
    const { send, calls } = spySend();

    await assert.doesNotReject(sendRegisterReminders(new Date(), { send }));

    const phones = calls.map((c) => c.phone).sort();
    assert.deepEqual(
      phones,
      [legacy.owner.phone, healthyV2.owner.phone].sort(),
      'the legacy outlet and the healthy v2 outlet are still reminded despite brokenV2 throwing mid-loop',
    );
  });
});
