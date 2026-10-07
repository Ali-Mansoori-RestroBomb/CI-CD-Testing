// server/src/controllers/hubSnapshot.test.js
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { buildSnapshot, isDesignatedHub, getHubSnapshot } from './hubSnapshot.controller.js';

let mongoServer, Restaurant, Staff, MenuItem, Table, TableSession, Order, Offer;
let openTable, openSession, dosa;
let restaurant, restaurantFlagOff, restaurantInactivePlan, restaurantNoOfflineFeature, restaurantOther;
const HUB_TOKEN = 'tok-hub';
const OTHER_TOKEN = 'tok-other';
// A real-looking preset id — a custom-role staff member's access comes from the
// CustomRole doc this points at (#28), not from anything on the Staff row itself.
const CUSTOM_ROLE_ID = new mongoose.Types.ObjectId();

describe('hubSnapshot — isDesignatedHub', () => {
  test('only the designated agent qualifies', () => {
    const r = { flags: { offlineHub: true }, hub: { agentId: 'a-1' }, printAgents: [{ token: 't', agentId: 'a-1' }] };
    assert.equal(isDesignatedHub(r, 't'), true);
  });

  test('a paired but undesignated agent does not', () => {
    const r = { flags: { offlineHub: true }, hub: { agentId: 'a-1' }, printAgents: [{ token: 't2', agentId: 'a-2' }] };
    assert.equal(isDesignatedHub(r, 't2'), false);
  });

  test('the flag being off disqualifies even the designated agent', () => {
    const r = { flags: { offlineHub: false }, hub: { agentId: 'a-1' }, printAgents: [{ token: 't', agentId: 'a-1' }] };
    assert.equal(isDesignatedHub(r, 't'), false);
  });

  test('no designation at all disqualifies', () => {
    const r = { flags: { offlineHub: true }, hub: { agentId: null }, printAgents: [{ token: 't', agentId: 'a-1' }] };
    assert.equal(isDesignatedHub(r, 't'), false);
  });
});

/** Drives the exported route handler with a fake req/res — no need to stand up Express
 *  for a token-lookup + two-gate handler; the point is covering the branches. */
async function callGetHubSnapshot(token, { header = 'authorization' } = {}) {
  const req = { headers: {} };
  if (token) req.headers[header] = header === 'authorization' ? `Bearer ${token}` : token;
  let statusCode = 200;
  let body;
  const res = {
    status(code) { statusCode = code; return this; },
    json(payload) { body = payload; return this; },
  };
  let nextErr;
  await getHubSnapshot(req, res, (err) => { nextErr = err; });
  return { status: statusCode, body, nextErr };
}

// One shared Mongo connection for both the buildSnapshot and the route-handler
// describes below — a top-level before/after (rather than one per describe) so the
// second describe isn't left disconnected by the first one's teardown.
before(async () => {
  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri());
  ({ default: Restaurant } = await import('../models/Restaurant.js'));
  ({ default: Staff } = await import('../models/Staff.js'));
  ({ default: MenuItem } = await import('../models/MenuItem.js'));
  ({ default: Table } = await import('../models/Table.js'));
  ({ default: TableSession } = await import('../models/TableSession.js'));
  ({ default: Order } = await import('../models/Order.js'));
  ({ default: Offer } = await import('../models/Offer.js'));

  restaurant = await Restaurant.create({
    name: 'Snapshot Test', slug: 'snap-' + Date.now(),
    orderType: 'delivery',
    owner: { name: 'O', email: 'o@x.com', phone: '0000000000', passwordHash: 'owner-hash' },
    plan: { tier: 'growth', isActive: true, notes: 'internal billing note', customMonthlyPrice: 999, featureOverrides: { fastPos: true, waitlist: true } },
    flags: { offlineHub: true },
    settings: {
      gstRatePercent: 5,
      timezone: 'Asia/Kolkata',
      // Three real credentials that live inside `settings` — the CRITICAL fix is that
      // none of these three may ever appear in the snapshot.
      inventoryLock: { enabled: true, mode: 'pin', pinHash: '$2b$10$fakeInventoryPinHashXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX' },
      kiosk: { enabled: true, exitPinHash: '$2b$10$fakeKioskExitPinHashXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX' },
      marketing: { googleBusiness: { connected: true, refreshTokenEnc: 'enc:v1:fakeGoogleRefreshTokenCiphertext==' } },
    },
    // Two agents: HUB_TOKEN is designated ('a-1'); OTHER_TOKEN is paired but NOT
    // designated ('a-2') — a print agent in the kitchen, not the hub.
    printAgents: [
      { token: HUB_TOKEN, agentId: 'a-1', platform: 'windows', createdAt: new Date() },
      { token: OTHER_TOKEN, agentId: 'a-2', platform: 'windows', createdAt: new Date() },
    ],
    hub: { agentId: 'a-1', port: 7180 },
    // Two tills the cloud has already labelled. The hub seeds its own registry from
    // these so a letter it issues during an outage cannot collide with one already
    // printed on a slip — Critical #2. Deliberately NOT sequential letters and one
    // with an areaName, so a test cannot pass by inventing an order of its own.
    offlineDevices: [
      { deviceId: 'cloud-tab-1', label: 'B', registeredAt: new Date(), areaName: 'Main counter' },
      { deviceId: 'cloud-tab-2', label: 'A', registeredAt: new Date() },
    ],
  });
  await Staff.create([
    { restaurantId: restaurant._id, name: 'Cashier', email: 'c@x.com', passwordHash: 'cash-hash', role: 'cashier', isActive: true },
    { restaurantId: restaurant._id, name: 'Gone', email: 'g@x.com', passwordHash: 'gone-hash', role: 'cashier', isActive: false },
    // A custom-role member: access comes entirely from CUSTOM_ROLE_ID's preset, plus
    // whatever this row's own `permissions` narrows further (#28).
    {
      restaurantId: restaurant._id, name: 'Preset Staffer', email: 'preset@x.com', passwordHash: 'preset-hash',
      role: 'custom', customRoleId: CUSTOM_ROLE_ID, permissions: ['inventory.view', 'orders.view'], isActive: true,
    },
    // A role that cannot use the POS at all — must never reach the roster.
    { restaurantId: restaurant._id, name: 'Kitchen Hand', email: 'kitchen@x.com', passwordHash: 'kitchen-hash', role: 'kitchen', isActive: true },
  ]);
  await MenuItem.create({
    restaurantId: restaurant._id,
    category: 'Starters',
    name: 'Paneer Tikka',
    price: 240,
    // Zone pricing, shaped like the pilot store's menu: `price` is the NON-AC
    // number and the AC number rides in zonePrices. Nothing else in this fixture
    // carries zonePrices, so before this the select could have dropped the field
    // and every test here would still have passed.
    zonePrices: [{ zone: 'ac', price: 300 }],
    zonePricingMode: 'explicit',
    isAvailable: true,
    availabilityMode: 'auto',
    courseOrder: 1,
    stationName: 'Grill',
    imageUrl: 'https://cdn.example.com/paneer-tikka.jpg',
    modifierGroups: [
      { id: 'mg-1', name: 'Spice level', required: false, min: 0, max: 1, options: [{ id: 'opt-1', label: 'Extra spicy', priceAdjust: 0 }] },
    ],
  });
  await Table.create({
    restaurantId: restaurant._id,
    tableNumber: 7,
    label: 'T7',
    floorOrWing: 'Ground',
    isAc: true,
    capacity: 4,
    tableType: 'dine_in',
  });
  // Deliberately inserted OUT OF ORDER — Mongo's natural (insertion/_id) order
  // would return these in creation order, which is not tableNumber order and not
  // category+sortOrder order. A sort regression can only be caught by a fixture
  // shaped like this; a single-row fixture (like the one above) can't fail it.
  // qrToken given explicitly on each — the schema's `unique: true` on that field is
  // NOT sparse, so a second table left to default to an implicit null would collide
  // with the one already created above.
  await Table.create([
    { restaurantId: restaurant._id, tableNumber: 12, label: 'T12', floorOrWing: 'Ground', isAc: true, capacity: 2, tableType: 'dine_in', qrToken: 'snap-test-qr-12' },
    { restaurantId: restaurant._id, tableNumber: 3, label: 'T3', floorOrWing: 'Ground', isAc: true, capacity: 2, tableType: 'dine_in', qrToken: 'snap-test-qr-3' },
  ]);
  await MenuItem.create([
    { restaurantId: restaurant._id, category: 'Beverages', name: 'Cold Coffee', price: 120, isAvailable: true, availabilityMode: 'auto', sortOrder: 2 },
    { restaurantId: restaurant._id, category: 'Beverages', name: 'Lassi', price: 90, isAvailable: true, availabilityMode: 'auto', sortOrder: 1 },
  ]);

  // Dine-in fixtures for Critical #4: an OPEN session on T7 with two rounds on it, and a
  // CLOSED one on T3 that must never reach the hub. Without open sessions in the
  // snapshot the hub had nothing to answer /orders/active-by-table with, so the spot
  // map rendered zero spots and dine-in could not be punched on the hub at all.
  openTable = await Table.findOne({ restaurantId: restaurant._id, tableNumber: 7 }).lean();
  const closedTable = await Table.findOne({ restaurantId: restaurant._id, tableNumber: 3 }).lean();
  dosa = await MenuItem.findOne({ restaurantId: restaurant._id, name: 'Paneer Tikka' }).lean();
  openSession = await TableSession.create({
    restaurantId: restaurant._id, tableId: openTable._id,
    startedAt: new Date('2026-09-03T12:00:00.000Z'),
    billRequestedAt: new Date('2026-09-03T13:00:00.000Z'),
    payment: { status: 'unpaid' },
    customerName: 'Riya', customerPhone: '9876543210',
    // A "10% up to 20" preset — the shape that exposed the bug. computeSessionBill
    // reads type/value/maxAmount and only falls back to `amount`, so a snapshot that
    // sends the amount alone bills 999 instead of the capped 20.
    manualDiscount: { discountType: 'percentage', type: 'percentage', value: 10, maxAmount: 20, amount: 999, presetName: 'Regular' },
    // A real credential on this document — it must never ride out to a shop PC.
    ownerTokenHash: '$2b$10$fakeSessionOwnerTokenHashXXXXXXXXXXXXXXXXXXXXXXXXXXXX',
  });
  const closedSession = await TableSession.create({
    restaurantId: restaurant._id, tableId: closedTable._id,
    startedAt: new Date('2026-09-03T09:00:00.000Z'), endedAt: new Date('2026-09-03T10:00:00.000Z'),
  });
  await Order.create([
    {
      restaurantId: restaurant._id, sessionId: openSession._id, tableId: openTable._id,
      orderNumber: 'ORD-0101', status: 'preparing', orderType: 'dine_in', customerName: 'Riya',
      total: 480, subtotal: 480, roundOff: 0, createdAt: new Date('2026-09-03T12:05:00.000Z'),
      charges: [{ name: 'Service', amount: 30 }],
      appliedOffer: { label: 'Lunch 10%', discountAmount: 48 },
      items: [
        { menuItemId: dosa._id, name: 'Paneer Tikka', price: 240, quantity: 2 },
        { name: 'Mineral Water', price: 20, quantity: 1, taxExempt: true },
        { name: 'Cancelled line', price: 100, quantity: 1, billAdjustment: { voided: true } },
      ],
    },
    {
      restaurantId: restaurant._id, sessionId: closedSession._id, tableId: closedTable._id,
      orderNumber: 'ORD-0100', status: 'served', orderType: 'dine_in',
      total: 90, createdAt: new Date('2026-09-03T09:05:00.000Z'),
      items: [{ name: 'Lassi', price: 90, quantity: 1 }],
    },
  ]);
  await Offer.create([
    {
      restaurantId: restaurant._id, label: 'Lunch 10%', type: 'percentage', value: 10,
      startAt: new Date('2026-01-01T00:00:00.000Z'), endAt: new Date('2030-01-01T00:00:00.000Z'),
      isActive: true, dailyWindow: { start: 720, end: 900 }, days: [1, 2, 3],
    },
    {
      restaurantId: restaurant._id, label: 'Expired deal', type: 'fixed', value: 50,
      startAt: new Date('2020-01-01T00:00:00.000Z'), endAt: new Date('2020-02-01T00:00:00.000Z'),
      isActive: false,
    },
  ]);

  // Fixtures for the route-handler branch coverage below.
  restaurantFlagOff = await Restaurant.create({
    name: 'Flag Off Shop', slug: 'snap-flagoff-' + Date.now(),
    owner: { name: 'O2', email: 'o2@x.com', phone: '1111111111', passwordHash: 'owner-hash-2' },
    plan: { tier: 'growth', isActive: true },
    flags: { offlineHub: false }, // designated, but the flag is off
    printAgents: [{ token: 'tok-flagoff', agentId: 'c-1', platform: 'windows', createdAt: new Date() }],
    hub: { agentId: 'c-1', port: 7180 },
  });
  restaurantInactivePlan = await Restaurant.create({
    name: 'Inactive Plan Shop', slug: 'snap-inactive-' + Date.now(),
    owner: { name: 'O3', email: 'o3@x.com', phone: '2222222222', passwordHash: 'owner-hash-3' },
    plan: { tier: 'growth', isActive: false },
    flags: { offlineHub: true },
    printAgents: [{ token: 'tok-inactive', agentId: 'd-1', platform: 'windows', createdAt: new Date() }],
    hub: { agentId: 'd-1', port: 7180 },
  });
  // Active plan, designated hub, flag on — but the tier itself has no `offlineMode`
  // feature (starter never does). This is Critical/High #4 of the final review: the
  // snapshot endpoint was the only hub surface checking `plan.isActive` alone,
  // without also checking the `offlineMode` plan feature the way order.socket.js's
  // `hub:role` push and the HTTP hub routes (requirePlanFeature('offlineMode')) do.
  restaurantNoOfflineFeature = await Restaurant.create({
    name: 'No Offline Feature Shop', slug: 'snap-nofeature-' + Date.now(),
    owner: { name: 'O5', email: 'o5@x.com', phone: '4444444444', passwordHash: 'owner-hash-5' },
    plan: { tier: 'starter', isActive: true },
    flags: { offlineHub: true },
    printAgents: [{ token: 'tok-nofeature', agentId: 'f-1', platform: 'windows', createdAt: new Date() }],
    hub: { agentId: 'f-1', port: 7180 },
  });
  restaurantOther = await Restaurant.create({
    name: 'Other Restaurant', slug: 'snap-other-' + Date.now(),
    owner: { name: 'O4', email: 'o4@x.com', phone: '3333333333', passwordHash: 'owner-hash-4' },
    plan: { tier: 'growth', isActive: true },
    flags: { offlineHub: true },
    printAgents: [{ token: 'tok-other-shop', agentId: 'e-1', platform: 'windows', createdAt: new Date() }],
    hub: { agentId: 'e-1', port: 7180 },
  });
});

after(async () => { await mongoose.disconnect(); await mongoServer?.stop(); });

describe('hubSnapshot — buildSnapshot', () => {
  test('carries the owner and active staff, with their hashes', async () => {
    const snap = await buildSnapshot(restaurant._id);
    const emails = snap.staff.map((s) => s.email).sort();
    // c@x.com (cashier) + o@x.com (owner) + preset@x.com (custom role, POS-eligible).
    // g@x.com (deactivated) and kitchen@x.com (kitchen role) must NOT appear — each has
    // its own dedicated test below.
    assert.deepEqual(emails, ['c@x.com', 'o@x.com', 'preset@x.com']);
    assert.equal(snap.staff.find((s) => s.email === 'o@x.com').role, 'owner');
    assert.ok(snap.staff.every((s) => typeof s.passwordHash === 'string' && s.passwordHash.length > 0));
  });

  test('every roster entry — owner and staff alike — carries restaurantId, like the cloud login response does', async () => {
    // Critical #2 of the final review: client/src/components/ProtectedOwner.jsx
    // bounces any user with no restaurantId back to /login, so a hub login that
    // omitted this field meant every POS screen redirected straight back to sign-in.
    const snap = await buildSnapshot(restaurant._id);
    assert.ok(snap.staff.length > 0, 'sanity: the roster must not be empty');
    for (const member of snap.staff) {
      assert.equal(member.restaurantId, String(restaurant._id), `${member.email} must carry restaurantId`);
    }
  });

  test('omits deactivated staff — a sacked cashier must not be able to log in on the hub', async () => {
    const snap = await buildSnapshot(restaurant._id);
    assert.ok(!snap.staff.some((s) => s.email === 'g@x.com'));
  });

  test('a custom-role member carries customRoleId and permissions intact — the hub has to enforce against them (2B)', async () => {
    const snap = await buildSnapshot(restaurant._id);
    const preset = snap.staff.find((s) => s.email === 'preset@x.com');
    assert.ok(preset, 'the custom-role staff member must be present');
    assert.equal(preset.role, 'custom');
    assert.equal(typeof preset.customRoleId, 'string');
    assert.equal(preset.customRoleId, String(CUSTOM_ROLE_ID));
    assert.deepEqual(preset.permissions, ['inventory.view', 'orders.view']);
  });

  test('a kitchen-role member never reaches the roster — that role cannot use the POS', async () => {
    const snap = await buildSnapshot(restaurant._id);
    assert.ok(!snap.staff.some((s) => s.email === 'kitchen@x.com'));
  });

  test('never leaks credentials — a structural scan, not a name-by-name guess', async () => {
    const snap = await buildSnapshot(restaurant._id);
    // Round-the-trip through JSON, same as what actually ships over the wire.
    const serialised = JSON.parse(JSON.stringify(snap));
    const SENSITIVE_KEY_RE = /pin|hash|secret|token|credential|password|refresh/i;
    const hits = [];
    const walk = (value, path) => {
      if (Array.isArray(value)) {
        value.forEach((v, i) => walk(v, `${path}[${i}]`));
      } else if (value && typeof value === 'object') {
        for (const [key, val] of Object.entries(value)) {
          const nextPath = path ? `${path}.${key}` : key;
          // The one intentional exemption: the staff roster's own passwordHash,
          // which is the entire point of this payload.
          const isStaffPasswordHash = key === 'passwordHash' && path.startsWith('staff[');
          if (SENSITIVE_KEY_RE.test(key) && !isStaffPasswordHash) hits.push(nextPath);
          walk(val, nextPath);
        }
      }
    };
    walk(serialised, '');
    assert.deepEqual(hits, [], `snapshot must carry no sensitive keys, found: ${hits.join(', ')}`);
  });

  test('carries operational settings the POS actually reads', async () => {
    const snap = await buildSnapshot(restaurant._id);
    assert.equal(snap.restaurant.settings.gstRatePercent, 5);
    assert.equal(snap.restaurant.settings.timezone, 'Asia/Kolkata');
  });

  test('narrows plan to tier, isActive and the feature grants — never billing notes or prices', async () => {
    const snap = await buildSnapshot(restaurant._id);
    assert.deepEqual(Object.keys(snap.restaurant.plan).sort(), ['featureOverrides', 'isActive', 'tier']);
    assert.equal(snap.restaurant.plan.notes, undefined);
    assert.equal(snap.restaurant.plan.customMonthlyPrice, undefined);
  });

  test('the hub resolves the same plan features the cloud does — a Custom-plan grant must not vanish on the hub', async () => {
    // Jalaram Kathiyawadi is tier "custom" with fastPos granted through featureOverrides.
    // The snapshot used to carry only tier + isActive, so on the hub hasPlanFeature(fastPos)
    // was false and the nav fell back to the old "Take order" screen instead of the new POS.
    const { getPlanFeatures } = await import('../config/plans.js');
    const cloud = await Restaurant.findById(restaurant._id).lean();
    const snap = await buildSnapshot(restaurant._id);
    assert.deepEqual(getPlanFeatures(snap.restaurant), getPlanFeatures(cloud));
    assert.equal(getPlanFeatures(snap.restaurant).fastPos, true);
    assert.equal(getPlanFeatures(snap.restaurant).waitlist, true);
  });

  test("the owner's smart-feature opt-outs travel too, so the hub honours a switch the owner turned off", async () => {
    await Restaurant.updateOne({ _id: restaurant._id }, { $set: { 'settings.smartFeatures': { waitlist: false } } });
    const { getPlanFeatures } = await import('../config/plans.js');
    const snap = await buildSnapshot(restaurant._id);
    assert.equal(getPlanFeatures(snap.restaurant).waitlist, false);
    await Restaurant.updateOne({ _id: restaurant._id }, { $unset: { 'settings.smartFeatures': '' } });
  });

  test('the version changes when the shop changes, so a stale hub is detectable', async () => {
    const a = await buildSnapshot(restaurant._id);
    await Restaurant.updateOne({ _id: restaurant._id }, { $set: { name: 'Renamed' } });
    const b = await buildSnapshot(restaurant._id);
    assert.notEqual(a.version, b.version);
    await Restaurant.updateOne({ _id: restaurant._id }, { $set: { name: 'Snapshot Test' } });
  });

  test('a menu item carries the fields the POS actually reads — not a select full of typos', async () => {
    const snap = await buildSnapshot(restaurant._id);
    const item = snap.menuItems.find((m) => m.name === 'Paneer Tikka');
    assert.ok(item, 'the seeded menu item must be present');
    assert.equal(item.name, 'Paneer Tikka');
    assert.equal(item.category, 'Starters');
    assert.equal(item.price, 240);
    assert.equal(item.isAvailable, true);
    assert.equal(item.imageUrl, 'https://cdn.example.com/paneer-tikka.jpg');
  });

  test('the whole discount reaches the hub, not just its amount', async () => {
    // The hub bills with the cloud's own computeSessionBill, which reads
    // type/value/maxAmount FIRST and falls back to `amount` only when they are absent.
    // Sending the amount alone did not fail — it billed 999 where the preset says 20.
    //
    // This asserts on buildSnapshot's OUTPUT deliberately. The first version of this
    // fix widened the database select and left the output mapping untouched, so every
    // added field was dropped one line later and the hub-side tests still passed
    // because they fed a hand-built snapshot instead of this function.
    const snap = await buildSnapshot(restaurant._id);
    const s = snap.openSessions.find((x) => String(x._id) === String(openSession._id));
    assert.ok(s, 'the open session must be in the snapshot');
    assert.equal(s.manualDiscount.type, 'percentage');
    assert.equal(s.manualDiscount.value, 10);
    assert.equal(s.manualDiscount.maxAmount, 20, 'without the cap the hub bills the persisted amount');
    assert.equal(s.customerName, 'Riya', 'the settle screen shows the guest');
    assert.equal(s.customerPhone, '9876543210');
  });

  test('an order carries the money fields the bill is computed from', async () => {
    // Each of these silently changes the total when missing: a charge disappears, an
    // offer stops discounting, an exempt line gets taxed, a voided line gets billed.
    const snap = await buildSnapshot(restaurant._id);
    const o = snap.openOrders.find((x) => x.orderNumber === 'ORD-0101');
    assert.ok(o);
    assert.deepEqual(o.charges, [{ name: 'Service', amount: 30 }]);
    assert.equal(o.appliedOffer.discountAmount, 48);
    assert.equal(o.subtotal, 480);

    const exempt = o.items.find((it) => it.name === 'Mineral Water');
    assert.equal(exempt.taxExempt, true, 'an exempt line must not enter the tax base');

    const voided = o.items.find((it) => it.name === 'Cancelled line');
    assert.equal(voided.billAdjustment?.voided, true, 'a voided line must not be billed');
  });

  test('zone pricing survives the snapshot — or every AC table bills at non-AC rates', async () => {
    // This is the one field whose loss costs money silently, and it has been lost
    // before: a getPublicMenu select once omitted zonePrices. That time it was
    // display-only, because the SERVER priced the order. Offline there is no
    // server — the client resolves the price from the menu the hub handed it and
    // that number is what gets stored, printed and billed. So a dropped field here
    // undercharges every AC table for the length of the outage, on every item,
    // with nothing in any log to say why the takings are short.
    const snap = await buildSnapshot(restaurant._id);
    const item = snap.menuItems.find((m) => m.name === 'Paneer Tikka');
    assert.ok(item, 'the seeded menu item must be present');
    assert.deepEqual(
      (item.zonePrices || []).map((z) => ({ zone: z.zone, price: z.price })),
      [{ zone: 'ac', price: 300 }],
      'the AC price must reach the hub intact',
    );
    // Half of zone pricing is knowing which zone the table is in. The price is
    // useless without it, so the two are asserted together rather than apart.
    const acTable = snap.tables.find((t) => t.label === 'T7');
    assert.ok(acTable, 'the seeded table must be present');
    assert.equal(acTable.isAc, true, 'without isAc the client cannot select the AC price it was sent');
  });

  test('a table carries its number and label — not a select full of typos', async () => {
    const snap = await buildSnapshot(restaurant._id);
    const table = snap.tables.find((t) => t.label === 'T7');
    assert.ok(table, 'the seeded table must be present');
    assert.equal(table.tableNumber, 7);
    assert.equal(table.label, 'T7');
  });

  // MINOR from the second review pass: table.controller.js's list sorts
  // { tableNumber: 1 }, and neither QsrPosPage nor TakeOrderPage sorts
  // client-side — they map the hub's response straight out. Without a matching
  // sort here, /tables and /tables/for-order come back in Mongo's natural
  // (creation) order, which on a real floor is a scrambled table picker.
  test('tables come back sorted by tableNumber, matching table.controller.js\'s list exactly', async () => {
    const snap = await buildSnapshot(restaurant._id);
    const tableNumbers = snap.tables.map((t) => t.tableNumber);
    assert.deepEqual(tableNumbers, [3, 7, 12], 'must be ascending by tableNumber, not creation order (12 and 3 were inserted before 7 was re-checked, in that order)');
  });

  /**
   * Critical #2. The hub has to assign the offline reference itself (spec §6) because a
   * tablet on the hub origin has a fresh, origin-scoped deviceId the cloud has never
   * seen. To do that without colliding with a letter the cloud already issued — which
   * would put the same reference on two different slips — it needs to know which
   * letters are taken. That list was simply absent from the snapshot.
   */
  test('carries the offlineDevices roster, so the hub cannot reissue a label the cloud already gave out', async () => {
    const snap = await buildSnapshot(restaurant._id);
    assert.ok(Array.isArray(snap.offlineDevices), 'offlineDevices must be on the snapshot');
    const byId = Object.fromEntries(snap.offlineDevices.map((d) => [d.deviceId, d]));
    assert.deepEqual(Object.keys(byId).sort(), ['cloud-tab-1', 'cloud-tab-2']);
    assert.equal(byId['cloud-tab-1'].label, 'B');
    assert.equal(byId['cloud-tab-2'].label, 'A');
    assert.equal(byId['cloud-tab-1'].areaName, 'Main counter');
  });

  test('an offlineDevices entry carries ONLY deviceId/label/areaName — the allow-list discipline holds', async () => {
    // This file's whole reason for being field-by-field: a past defect leaked otpCode,
    // two pin hashes and an encrypted Google refresh token onto a shop PC. A new array
    // is exactly where the next one would ride in, so it is named field by field too —
    // registeredAt/lastSeenAt are operational bookkeeping the hub has no use for.
    const snap = await buildSnapshot(restaurant._id);
    for (const d of snap.offlineDevices) {
      assert.deepEqual(Object.keys(d).sort(), ['areaName', 'deviceId', 'label'],
        `unexpected fields on an offlineDevices entry: ${Object.keys(d).join(', ')}`);
    }
  });

  test('offlineDevices does not also ride along inside `restaurant`', async () => {
    const snap = await buildSnapshot(restaurant._id);
    assert.equal(snap.restaurant.offlineDevices, undefined,
      'it belongs at the top level beside tables/staff, not duplicated into the shop document');
  });

  /**
   * Critical #4. Plan 2A deferred `/orders/active-by-table` and `/offers` "until Plan 2B
   * decides how open sessions and unsettled orders reach the snapshot", and 2B never
   * did. `useSpotMapData` got `[]` from both, so the spot map rendered ZERO spots and a
   * dine-in order could not be punched on the hub at all — for the store type the spec
   * itself nominates as the pilot.
   */
  test('carries the OPEN table sessions, and only those', async () => {
    const snap = await buildSnapshot(restaurant._id);
    assert.ok(Array.isArray(snap.openSessions));
    assert.equal(snap.openSessions.length, 1, 'a session that has already ended is not a running bill');
    const [s] = snap.openSessions;
    assert.equal(s._id, String(openSession._id));
    assert.equal(s.tableId, String(openTable._id));
    assert.equal(s.paymentStatus, 'unpaid');
    assert.ok(s.billRequestedAt, 'the spot map shows "Bill asked" off this');
  });

  test('an open session carries no ownerTokenHash — the allow-list discipline holds one level down too', async () => {
    const snap = await buildSnapshot(restaurant._id);
    for (const s of snap.openSessions) {
      assert.equal(s.ownerTokenHash, undefined, 'a bcrypt session-ownership hash must never reach a shop PC');
      // A closed allow-list, not a spread: every key here was chosen. `manualDiscount`,
      // `customerName` and `customerPhone` earn their place because computeSessionBill
      // and the bill header read them; anything NOT listed (ownerTokenHash above all)
      // must fail this assertion rather than ride along.
      assert.deepEqual(
        Object.keys(s).sort(),
        ['_id', 'billRequestedAt', 'customerName', 'customerPhone', 'manualDiscount',
          'manualDiscountAmount', 'mergedTableIds', 'paymentStatus', 'startedAt', 'tableId'].sort(),
      );
    }
  });

  test('carries the unsettled orders on those sessions, so a table shows its running bill', async () => {
    const snap = await buildSnapshot(restaurant._id);
    assert.ok(Array.isArray(snap.openOrders));
    assert.equal(snap.openOrders.length, 1, 'an order on a closed session is already billed and gone');
    const [o] = snap.openOrders;
    assert.equal(o.orderNumber, 'ORD-0101');
    assert.equal(o.sessionId, String(openSession._id));
    assert.equal(o.total, 480);
    assert.equal(o.customerName, 'Riya');
    // Spelled out in full: the two billing flags are added ONLY when true, so an
    // ordinary line must stay clean and the exempt/voided lines must carry theirs.
    assert.deepEqual(o.items, [
      { menuItemId: String(dosa._id), name: 'Paneer Tikka', price: 240, quantity: 2 },
      { menuItemId: null, name: 'Mineral Water', price: 20, quantity: 1, taxExempt: true },
      { menuItemId: null, name: 'Cancelled line', price: 100, quantity: 1, billAdjustment: { voided: true } },
    ]);
  });

  test('menu items carry prepTime — the spot map colours a tile overdue off prep + buffer', async () => {
    const snap = await buildSnapshot(restaurant._id);
    assert.ok(snap.menuItems.every((m) => 'prepTime' in m), 'without it every tile computes a 0-minute allowance');
  });

  test('carries the offers, field by field, so the POS can apply a deal during an outage', async () => {
    const snap = await buildSnapshot(restaurant._id);
    assert.ok(Array.isArray(snap.offers));
    const lunch = snap.offers.find((o) => o.label === 'Lunch 10%');
    assert.ok(lunch, 'an active offer must be present');
    assert.equal(lunch.type, 'percentage');
    assert.equal(lunch.value, 10);
    assert.deepEqual(lunch.days, [1, 2, 3]);
    assert.equal(lunch.dailyWindow.start, 720);
    // startAt/endAt ride along because the hub re-checks the window at REQUEST time —
    // a snapshot synced this morning cannot decide what is live this evening.
    assert.ok(lunch.startAt && lunch.endAt);
  });

  test('an offer carries only the fields the POS evaluates', async () => {
    const snap = await buildSnapshot(restaurant._id);
    const allowed = [
      '_id', 'label', 'type', 'value', 'minOrderAmount', 'code', 'itemIds', 'startAt', 'endAt',
      'isActive', 'maxUses', 'usageCount', 'comboItems', 'comboPrice', 'priceOverrides',
      'dailyWindow', 'days',
    ];
    for (const o of snap.offers) {
      for (const k of Object.keys(o)) {
        assert.ok(allowed.includes(k), `unexpected field on an offer: ${k}`);
      }
    }
  });

  // Same story for the menu: menu.controller.js's listItems (which also answers
  // /menu/order-items) sorts { category: 1, sortOrder: 1 }.
  test('menu items come back sorted by category then sortOrder, matching menu.controller.js\'s listItems exactly', async () => {
    const snap = await buildSnapshot(restaurant._id);
    const categoriesInOrder = snap.menuItems.map((m) => m.category);
    assert.deepEqual(categoriesInOrder, ['Beverages', 'Beverages', 'Starters'], 'categories must sort alphabetically ahead of anything sortOrder does within them');
    const beveragesInOrder = snap.menuItems.filter((m) => m.category === 'Beverages').map((m) => m.name);
    assert.deepEqual(beveragesInOrder, ['Lassi', 'Cold Coffee'], 'within one category, items must follow sortOrder (Lassi=1 before Cold Coffee=2), not insertion order (Cold Coffee was created first)');
  });
});

describe('hubSnapshot — getHubSnapshot (route handler)', () => {
  test('the designated hub, flag on, active plan — 200 with the full snapshot', async () => {
    const { status, body } = await callGetHubSnapshot(HUB_TOKEN);
    assert.equal(status, 200);
    assert.equal(body.restaurant.name, 'Snapshot Test');
    assert.ok(Array.isArray(body.staff) && body.staff.length > 0);
  });

  test('a paired but undesignated agent — 403', async () => {
    const { status, body } = await callGetHubSnapshot(OTHER_TOKEN);
    assert.equal(status, 403);
    assert.equal(body.error, 'this device is not the designated hub');
  });

  test('the flag being off — 403, even for the designated agent', async () => {
    const { status, body } = await callGetHubSnapshot('tok-flagoff');
    assert.equal(status, 403);
    assert.equal(body.error, 'this device is not the designated hub');
  });

  test('an inactive plan — 403', async () => {
    const { status, body } = await callGetHubSnapshot('tok-inactive');
    assert.equal(status, 403);
    assert.equal(body.error, 'plan is not active');
  });

  test('an active plan whose tier has no offlineMode feature — 403, even though it is designated and active', async () => {
    const { status, body } = await callGetHubSnapshot('tok-nofeature');
    assert.equal(status, 403);
    assert.equal(body.error, 'offline mode is not on your plan');
  });

  test('an agent belonging to a DIFFERENT restaurant gets its OWN snapshot, never this one\'s', async () => {
    const { status, body } = await callGetHubSnapshot('tok-other-shop');
    assert.equal(status, 200);
    assert.equal(body.restaurant.name, 'Other Restaurant');
    assert.notEqual(body.restaurant.name, restaurant.name);
  });

  test('an unknown token — 401', async () => {
    const { status, body } = await callGetHubSnapshot('tok-does-not-exist');
    assert.equal(status, 401);
    assert.equal(body.error, 'unknown agent token');
  });
});
