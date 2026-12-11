import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Restaurant from '../models/Restaurant.js';
import Staff from '../models/Staff.js';
import { patchMe } from './restaurant.controller.js';

let mongo;
before(async () => { mongo = await MongoMemoryServer.create(); await mongoose.connect(mongo.getUri()); });
after(async () => { await mongoose.disconnect(); await mongo.stop(); });
beforeEach(async () => {
  await Restaurant.deleteMany({});
  await Staff.deleteMany({});
});

function mockReqRes(restaurantId, body) {
  const req = { user: { restaurantId, id: restaurantId }, body };
  let payload, status = 200;
  const res = { status(c){ status = c; return this; }, json(p){ payload = p; return this; } };
  return { req, res, get: () => ({ status, payload }) };
}

test('fastOrderMode saves a valid value and rejects junk', async () => {
  const r = await Restaurant.create({
    name: 'Cafe',
    segment: 'cafe',
    owner: { name: 'Owner', email: 'owner@test.com', phone: '9999999999', passwordHash: 'hash' }
  });
  const { req, res, get } = mockReqRes(r._id.toString(), { settings: { fastOrderMode: 'takeaway' } });
  await patchMe(req, res, (e) => { if (e) throw e; });
  const after1 = await Restaurant.findById(r._id);
  assert.equal(after1.settings.fastOrderMode, 'takeaway');

  const { req: r2, res: s2 } = mockReqRes(r._id.toString(), { settings: { fastOrderMode: 'nonsense' } });
  await patchMe(r2, s2, (e) => { if (e) throw e; });
  const after2 = await Restaurant.findById(r._id);
  assert.equal(after2.settings.fastOrderMode, 'takeaway'); // unchanged — junk dropped
});

test('kitchen.mode saves kot_only', async () => {
  const r = await Restaurant.create({
    name: 'Cafe',
    segment: 'cafe',
    owner: { name: 'Owner', email: 'owner@test.com', phone: '9999999999', passwordHash: 'hash' }
  });
  const { req, res } = mockReqRes(r._id.toString(), { settings: { kitchen: { mode: 'kot_only' } } });
  await patchMe(req, res, (e) => { if (e) throw e; });
  const after1 = await Restaurant.findById(r._id);
  assert.equal(after1.settings.kitchen.mode, 'kot_only');
});

test('kitchen.mode invalid does not clobber existing kitchen keys', async () => {
  const r = await Restaurant.create({
    name: 'Cafe',
    segment: 'cafe',
    owner: { name: 'Owner', email: 'owner@test.com', phone: '9999999999', passwordHash: 'hash' },
    settings: {
      kitchen: {
        mode: 'kds',
        railModeEnabled: true,
        cafeMode: true,
        autoFireBufferMinutes: 5
      }
    }
  });
  const { req, res } = mockReqRes(r._id.toString(), { settings: { kitchen: { mode: 'invalid' } } });
  await patchMe(req, res, (e) => { if (e) throw e; });
  const after = await Restaurant.findById(r._id);
  assert.equal(after.settings.kitchen.railModeEnabled, true, 'railModeEnabled should be preserved');
  assert.equal(after.settings.kitchen.cafeMode, true, 'cafeMode should be preserved');
  assert.equal(after.settings.kitchen.autoFireBufferMinutes, 5, 'autoFireBufferMinutes should be preserved');
  assert.equal(after.settings.kitchen.mode, 'kds', 'invalid mode should not be set, default preserved');
});

// ── The Kitchen settings screen actually saving ───────────────────────────────
//
// The merge above whitelists what may be written. It once named only `mode`, so
// every other control on the Kitchen screen posted 200 and changed nothing: the
// incoming value was dropped and the stored one echoed straight back. Reported as
// "Smart KOT Rail won't turn off" — it would not turn ON either.

/** A store with the rail already running, as Sip & Kush was. */
async function railStore(overrides = {}) {
  return Restaurant.create({
    name: 'Rail Cafe',
    segment: 'cafe',
    owner: { name: 'Owner', email: `owner${Math.random()}@test.com`, phone: '9999999999', passwordHash: 'hash' },
    settings: { kitchen: { railModeEnabled: true, autoFireBufferMinutes: 5, ...overrides } },
  });
}

test('Smart KOT Rail can be turned OFF — the reported bug', async () => {
  const r = await railStore();
  const { req, res } = mockReqRes(r._id.toString(), { settings: { kitchen: { railModeEnabled: false, autoFireBufferMinutes: 5 } } });
  await patchMe(req, res, (e) => { if (e) throw e; });
  const after = await Restaurant.findById(r._id);
  assert.equal(after.settings.kitchen.railModeEnabled, false, 'the rail must actually switch off');
});

test('Smart KOT Rail can be turned back ON', async () => {
  const r = await railStore({ railModeEnabled: false });
  const { req, res } = mockReqRes(r._id.toString(), { settings: { kitchen: { railModeEnabled: true, autoFireBufferMinutes: 3 } } });
  await patchMe(req, res, (e) => { if (e) throw e; });
  const after = await Restaurant.findById(r._id);
  assert.equal(after.settings.kitchen.railModeEnabled, true);
});

test('the auto-fire buffer saves, and stays inside its range', async () => {
  const r = await railStore();
  const { req, res } = mockReqRes(r._id.toString(), { settings: { kitchen: { railModeEnabled: true, autoFireBufferMinutes: 9 } } });
  await patchMe(req, res, (e) => { if (e) throw e; });
  assert.equal((await Restaurant.findById(r._id)).settings.kitchen.autoFireBufferMinutes, 9);

  const { req: r2, res: s2 } = mockReqRes(r._id.toString(), { settings: { kitchen: { railModeEnabled: true, autoFireBufferMinutes: 999 } } });
  await patchMe(r2, s2, (e) => { if (e) throw e; });
  assert.equal((await Restaurant.findById(r._id)).settings.kitchen.autoFireBufferMinutes, 15, 'clamped to the 15 minute ceiling');
});

test('kitchen stations save, including a station printer', async () => {
  const r = await railStore();
  const { req, res } = mockReqRes(r._id.toString(), {
    settings: { kitchen: { railModeEnabled: true, stations: [{ name: 'Tandoor', courseOrders: [1], chefCount: 2, printerKey: 'kot-tandoor' }] } },
  });
  await patchMe(req, res, (e) => { if (e) throw e; });
  const [station] = (await Restaurant.findById(r._id)).settings.kitchen.stations;
  assert.equal(station.name, 'Tandoor');
  assert.equal(station.printerKey, 'kot-tandoor', 'KOT printer routing could never be saved either');
});

test('kitchen station saves assigned active kitchen chefs', async () => {
  const restaurant = await railStore();

  const chef = await Staff.create({
    restaurantId: restaurant._id,
    name: 'Test Chef',
    email: 'chef-assignment@test.com',
    phone: '9999999991',
    passwordHash: 'test-hash',
    role: 'kitchen',
    isActive: true,
  });

  const { req, res } = mockReqRes(restaurant._id.toString(), {
    settings: {
      kitchen: {
        stations: [{
          name: 'Tandoor',
          courseOrders: [1],
          chefCount: 2,
          staffIds: [chef._id.toString()],
        }],
      },
    },
  });

  await patchMe(req, res, (error) => {
    if (error) throw error;
  });

  const savedRestaurant = await Restaurant.findById(restaurant._id);
  const [station] = savedRestaurant.settings.kitchen.stations;

  assert.deepEqual(
    station.staffIds.map(String),
    [chef._id.toString()],
    'The assigned chef ID should be saved on the station'
  );
});

test('a key the screen did not send is still preserved', async () => {
  // The property the original merge was written to protect — it must survive.
  const r = await railStore({ cafeMode: true });
  const { req, res } = mockReqRes(r._id.toString(), { settings: { kitchen: { railModeEnabled: false } } });
  await patchMe(req, res, (e) => { if (e) throw e; });
  const after = await Restaurant.findById(r._id);
  assert.equal(after.settings.kitchen.cafeMode, true, 'untouched keys must not be dropped');
  assert.equal(after.settings.kitchen.railModeEnabled, false);
});
