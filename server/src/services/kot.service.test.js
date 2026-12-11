import { describe, it, test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mem;

before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri());
  await import('../models/Order.js');
  await import('../models/Restaurant.js');
  await import('../models/PrintJob.js');
});

after(async () => {
  await mongoose.disconnect();
  await mem.stop();
});

beforeEach(async () => {
  for (const coll of Object.values(mongoose.connection.collections)) {
    await coll.deleteMany({});
  }
});

describe('KOT schema additions', () => {
  it('Order schema: kotPrints[] defaults to empty array', async () => {
    const Order = mongoose.model('Order');
    const order = await Order.create({
      restaurantId: new mongoose.Types.ObjectId(),
      customerName: 'Test',
      items: [{ name: 'Tea', quantity: 1, price: 20 }],
      subtotal: 20,
      total: 20,
      status: 'received',
      orderType: 'dine_in',
    });
    assert.deepEqual(order.kotPrints, []);
  });

  it('Order schema: kotPrints[] accepts an entry with full snapshot', async () => {
    const Order = mongoose.model('Order');
    const order = await Order.create({
      restaurantId: new mongoose.Types.ObjectId(),
      customerName: 'Test',
      items: [{ name: 'Tea', quantity: 1, price: 20 }],
      subtotal: 20,
      total: 20,
      status: 'received',
      orderType: 'dine_in',
    });
    order.kotPrints.push({
      sequence: 1,
      isReprint: false,
      triggeredBy: 'auto-punch',
      itemSnapshot: [{ name: 'Tea', quantity: 1 }],
    });
    await order.save();
    const reloaded = await Order.findById(order._id).lean();
    assert.equal(reloaded.kotPrints.length, 1);
    assert.equal(reloaded.kotPrints[0].sequence, 1);
    assert.equal(reloaded.kotPrints[0].triggeredBy, 'auto-punch');
  });

  it('Restaurant schema: settings.kot.enabled defaults to true', async () => {
    const Restaurant = mongoose.model('Restaurant');
    const r = await Restaurant.create({
      name: 'Test',
      slug: 'test-' + Date.now(),
      owner: {
        name: 'Owner',
        email: 'owner@test.com',
        phone: '9999999999',
        passwordHash: 'hash',
      },
      plan: { tier: 'starter', isActive: true },
    });
    assert.equal(r.settings?.kot?.enabled, true);
  });

  it('PrintJob schema: accepts type="kot"', async () => {
    const PrintJob = mongoose.model('PrintJob');
    const job = await PrintJob.create({
      restaurantId: new mongoose.Types.ObjectId(),
      type: 'kot',
      payload: 'ZHVtbXk=',
      label: 'KOT for ORD-0001',
    });
    assert.equal(job.type, 'kot');
  });

  it('legacy restaurant without settings.kot reads as kot-enabled via "=== false" check', async () => {
    // Simulate a doc saved before this commit: no settings.kot key in raw BSON.
    // Bypass Mongoose defaults by writing the raw object via the underlying collection.
    const raw = {
      name: 'Legacy Cafe',
      slug: 'legacy-' + Date.now(),
      plan: { tier: 'starter', isActive: true },
      settings: { currency: 'INR' }, // no `kot` key
    };
    await mongoose.model('Restaurant').collection.insertOne(raw);

    const r = await mongoose.model('Restaurant').findOne({ slug: raw.slug }).lean();
    // The Mongoose default is NOT applied retroactively — the field stays undefined.
    assert.equal(r.settings?.kot, undefined);
    // Consumer pattern: kot is enabled unless explicitly === false.
    const kotDisabled = r.settings?.kot?.enabled === false;
    assert.equal(kotDisabled, false, 'legacy doc must NOT count as disabled');
  });

  // ── printOrderKOT — print lifecycle tests ──────────────────────────────────

  async function makeRestaurant(overrides = {}) {
    const Restaurant = mongoose.model('Restaurant');
    return await Restaurant.create({
      name: 'Test Cafe',
      slug: 'test-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
      owner: {
        name: 'Owner',
        email: 'owner-' + Date.now() + '@test.com',
        phone: '9999999999',
        passwordHash: 'hash',
      },
      plan: { tier: 'starter', isActive: true },
      settings: {
        printerType: 'agent',
        lanPrinterIp: '10.0.0.99',
        lanPrinterPort: 9100,
        ...overrides,
      },
    });
  }

  async function makeOrder(restaurantId, items = [{ name: 'Tea', quantity: 1, price: 20 }]) {
    const Order = mongoose.model('Order');
    return await Order.create({
      restaurantId,
      customerName: 'Test',
      orderType: 'dine_in',
      items,
      subtotal: 20, total: 20, status: 'received',
    });
  }

  test('printOrderKOT: appends kotPrints[] entry on success (relay mode)', async () => {
    process.env.PRINT_MODE = 'relay';
    const r = await makeRestaurant();
    const o = await makeOrder(r._id);
    const result = await printOrderKOT(o, r, { triggeredBy: 'auto-punch' });
    assert.equal(result.printed, true);
    assert.equal(result.sequence, 1);
    const reloaded = await mongoose.model('Order').findById(o._id).lean();
    assert.equal(reloaded.kotPrints.length, 1);
    assert.equal(reloaded.kotPrints[0].sequence, 1);
    assert.equal(reloaded.kotPrints[0].triggeredBy, 'auto-punch');
    assert.equal(reloaded.kotPrints[0].isReprint, false);
    assert.ok(reloaded.kotPrints[0].itemSnapshot.length === 1);
    const PrintJob = mongoose.model('PrintJob');
    const jobs = await PrintJob.find({ restaurantId: r._id, type: 'kot' });
    assert.equal(jobs.length, 1);
  });

  test('printOrderKOT: skips silently when settings.kot.enabled === false', async () => {
    process.env.PRINT_MODE = 'relay';
    const r = await makeRestaurant({ kot: { enabled: false } });
    const o = await makeOrder(r._id);
    const result = await printOrderKOT(o, r, { triggeredBy: 'auto-punch' });
    assert.equal(result.printed, false);
    assert.equal(result.reason, 'disabled');
    const reloaded = await mongoose.model('Order').findById(o._id).lean();
    assert.equal(reloaded.kotPrints.length, 0);
  });

  // Task 4: gate dropped — printerType='bluetooth' now queues just like 'agent'
  test('printOrderKOT: queues (prints) when printerType === "bluetooth" (gate dropped)', async () => {
    process.env.PRINT_MODE = 'relay';
    const r = await makeRestaurant({ printerType: 'bluetooth' });
    const o = await makeOrder(r._id);
    const result = await printOrderKOT(o, r, { triggeredBy: 'auto-punch' });
    assert.equal(result.printed, true);
    const reloaded = await mongoose.model('Order').findById(o._id).lean();
    assert.equal(reloaded.kotPrints.length, 1);
  });

  test('printOrderKOT: skips silently when no printer configured', async () => {
    process.env.PRINT_MODE = 'relay';
    const r = await makeRestaurant({ printerType: 'none', lanPrinterIp: undefined });
    const o = await makeOrder(r._id);
    const result = await printOrderKOT(o, r, { triggeredBy: 'auto-punch' });
    assert.equal(result.printed, false);
  });

  test('printOrderKOT (reprint): replays from explicit items snapshot, appends new entry', async () => {
    process.env.PRINT_MODE = 'relay';
    const r = await makeRestaurant();
    let o = await makeOrder(r._id, [{ name: 'Original', quantity: 1, price: 50 }]);
    // First auto-print
    await printOrderKOT(o, r, { triggeredBy: 'auto-punch' });
    o = await mongoose.model('Order').findById(o._id);
    const originalSnapshot = o.kotPrints[0].itemSnapshot.map((s) => ({ name: s.name, quantity: s.quantity }));

    // Reprint using the original snapshot
    const result = await printOrderKOT(o, r, {
      triggeredBy: 'manual-reprint',
      items: originalSnapshot,
      sequence: 1,
      isReprint: true,
    });
    assert.equal(result.printed, true);
    o = await mongoose.model('Order').findById(o._id);
    assert.equal(o.kotPrints.length, 2);
    assert.equal(o.kotPrints[1].triggeredBy, 'manual-reprint');
    assert.equal(o.kotPrints[1].isReprint, true);
    assert.equal(o.kotPrints[1].sequence, 1);
  });

  test('printOrderKOT (reprint): without explicit sequence, increments to next', async () => {
    process.env.PRINT_MODE = 'relay';
    const r = await makeRestaurant();
    let o = await makeOrder(r._id);
    await printOrderKOT(o, r, { triggeredBy: 'auto-punch' });
    o = await mongoose.model('Order').findById(o._id);

    const result = await printOrderKOT(o, r, { triggeredBy: 'manual-reprint', isReprint: true });
    assert.equal(result.sequence, 2);
  });

  test('printOrderKOT: still works regardless of settings.kot.enabled when manually reprinted', async () => {
    process.env.PRINT_MODE = 'relay';
    const r = await makeRestaurant({ kot: { enabled: false } });
    const o = await makeOrder(r._id);
    // Manual reprint must bypass the disabled-toggle (explicit user action).
    const result = await printOrderKOT(o, r, { triggeredBy: 'manual-reprint', forceEnabled: true });
    assert.equal(result.printed, true);
  });

  test('printOrderKOT: when queuePrintJob throws, kotPrints stays empty, returns reason="print_failed"', async () => {
    process.env.PRINT_MODE = 'relay';
    const r = await makeRestaurant();
    const o = await makeOrder(r._id);

    // Dynamically import and stub sendToPrinter via module.exports replacement.
    // We patch the module's namespace to throw an error on the next call.
    const kotServiceModule = await import('./kot.service.js?stub=' + Math.random());
    // Use a conditional: pass an order that will cause sendToPrinter to be called,
    // but intercept it by throwing from a wrapper.
    // Since we cannot stub the imported sendToPrinter directly in ES modules,
    // we instead invoke a path that forces an error at the printer level.
    // Simpler approach: call the function with a lanPrinter config, then monkey-patch
    // the printer module at the global level.

    // Create a test scenario where we trigger the printer and it fails.
    // We'll wrap the service call in a custom context where printer.service fails.
    // For now, manually verify the error path: call with a bad printer config that will fail.
    // Actually, the simplest is to just test that when sendToPrinter would fail,
    // the order doesn't get the kotPrints stamp.

    // Alternative: use a mock by re-importing the module with injection.
    // The cleanest way: manually call the path that fails, without stubbing.
    // Since sendToPrinter is already wrapped in try/catch, we can verify the behavior
    // by observing that when sendToPrinter throws (which it will on printer error),
    // kotPrints stays empty.

    // For this test, simulate a printer module failure by importing both services
    // and ensuring the printer fails deterministically.
    const PrintJob = mongoose.model('PrintJob');
    const origCreate = PrintJob.create.bind(PrintJob);
    PrintJob.create = async () => { throw new Error('fake printer offline'); };
    try {
      const result = await printOrderKOT(o, r, { triggeredBy: 'auto-punch' });
      assert.equal(result.printed, false);
      assert.equal(result.reason, 'print_failed');
      const reloaded = await mongoose.model('Order').findById(o._id).lean();
      assert.equal(reloaded.kotPrints.length, 0);
    } finally {
      PrintJob.create = origCreate;
    }
  });
});

// ---------------------------------------------------------------------------
// printOrderKOT — always queues (gate dropped, V1 print agent unification)
// ---------------------------------------------------------------------------

describe('printOrderKOT — always queues (gate dropped, V1 print agent unification)', () => {
  beforeEach(async () => {
    process.env.PRINT_MODE = 'relay';
  });

  test('printerType=agent → KOT queues with printerKey=kot', async () => {
    const Restaurant = mongoose.model('Restaurant');
    const Order = mongoose.model('Order');
    const PrintJob = mongoose.model('PrintJob');
    const r = await Restaurant.create({
      name: 'T', slug: 'kot-agent-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
      orderType: 'delivery',
      owner: { name: 'O', email: 'o' + Math.random() + '@x.com', phone: '0000000000', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
      settings: { printerType: 'agent', kot: { enabled: true } },
    });
    const o = await Order.create({
      restaurantId: r._id, customerName: 't', items: [{ name: 'Tea', quantity: 1, price: 20 }],
      subtotal: 20, total: 20, status: 'received', orderType: 'delivery',
    });
    const result = await printOrderKOT(o, r, { triggeredBy: 'auto-punch' });
    assert.equal(result.printed, true);
    const jobs = await PrintJob.find({ restaurantId: r._id, type: 'kot' });
    assert.equal(jobs.length, 1);
    assert.equal(jobs[0].printerKey, 'kot');
  });

  test('printerType=bluetooth → KOT still queues (gate dropped)', async () => {
    const Restaurant = mongoose.model('Restaurant');
    const Order = mongoose.model('Order');
    const r = await Restaurant.create({
      name: 'T', slug: 'kot-bt-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
      orderType: 'delivery',
      owner: { name: 'O', email: 'o' + Math.random() + '@x.com', phone: '0000000000', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
      settings: { printerType: 'bluetooth', kot: { enabled: true } },
    });
    const o = await Order.create({
      restaurantId: r._id, customerName: 't', items: [{ name: 'Tea', quantity: 1, price: 20 }],
      subtotal: 20, total: 20, status: 'received', orderType: 'delivery',
    });
    const result = await printOrderKOT(o, r, { triggeredBy: 'auto-punch' });
    assert.equal(result.printed, true);
  });

  test('printerType=none → KOT skipped (no printer configured)', async () => {
    const Restaurant = mongoose.model('Restaurant');
    const Order = mongoose.model('Order');
    const r = await Restaurant.create({
      name: 'T', slug: 'kot-none-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
      orderType: 'delivery',
      owner: { name: 'O', email: 'o' + Math.random() + '@x.com', phone: '0000000000', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
      settings: { printerType: 'none', kot: { enabled: true } },
    });
    const o = await Order.create({
      restaurantId: r._id, customerName: 't', items: [{ name: 'Tea', quantity: 1, price: 20 }],
      subtotal: 20, total: 20, status: 'received', orderType: 'delivery',
    });
    const result = await printOrderKOT(o, r, { triggeredBy: 'auto-punch' });
    assert.equal(result.printed, false);
    assert.equal(result.reason, 'no_printer');
  });

  test('settings.kot.enabled=false still skips (toggle stays)', async () => {
    const Restaurant = mongoose.model('Restaurant');
    const Order = mongoose.model('Order');
    const r = await Restaurant.create({
      name: 'T', slug: 'kot-off-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
      orderType: 'delivery',
      owner: { name: 'O', email: 'o' + Math.random() + '@x.com', phone: '0000000000', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
      settings: { printerType: 'agent', kot: { enabled: false } },
    });
    const o = await Order.create({
      restaurantId: r._id, customerName: 't', items: [{ name: 'Tea', quantity: 1, price: 20 }],
      subtotal: 20, total: 20, status: 'received', orderType: 'delivery',
    });
    const result = await printOrderKOT(o, r, { triggeredBy: 'auto-punch' });
    assert.equal(result.printed, false);
    assert.equal(result.reason, 'disabled');
  });
});

// ---------------------------------------------------------------------------
// buildEscPosKOT — pure-function builder tests (no DB required)
// ---------------------------------------------------------------------------

import { buildEscPosKOT, buildEscPosKOTSample, printOrderKOT } from './kot.service.js';

function bufContains(buf, needle) {
  return buf.indexOf(Buffer.from(needle, 'utf8')) !== -1;
}

const sampleRestaurant = {
  _id: new mongoose.Types.ObjectId(),
  name: 'Test Cafe',
  settings: {},
};

const baseOrder = {
  orderNumber: 'ORD-0142',
  createdAt: new Date('2026-05-01T09:02:00Z'),
  tableNumber: 7,
  tokenNumber: 42,
  items: [
    {
      name: 'Paneer Tikka',
      quantity: 2,
      variantLabel: 'Half',
      selectedModifiers: [{ label: 'Extra Cheese' }],
      specialInstructions: 'no onions',
      stationName: 'Tandoor',
    },
    { name: 'Butter Naan', quantity: 1, stationName: 'Tandoor' },
    { name: 'Masala Chai', quantity: 3, stationName: 'Bar' },
  ],
};

describe('buildEscPosKOT', () => {
  test('dine-in order renders **KOT** header + channel + order #', () => {
    const buf = buildEscPosKOT(baseOrder, sampleRestaurant, { sequence: 1, isReprint: false });
    assert.ok(bufContains(buf, '** KOT **'));
    assert.ok(bufContains(buf, 'ORD-0142'));
    assert.ok(bufContains(buf, 'DINE-IN'));
    assert.ok(bufContains(buf, 'Table 7'));
    assert.ok(bufContains(buf, 'Token #42'));
  });

  test('counter order renders COUNTER channel', () => {
    const buf = buildEscPosKOT({ ...baseOrder, orderType: 'counter' }, sampleRestaurant, { sequence: 1 });
    assert.ok(bufContains(buf, 'COUNTER'));
  });

  test('delivery order renders DELIVERY channel', () => {
    const buf = buildEscPosKOT({ ...baseOrder, orderType: 'delivery' }, sampleRestaurant, { sequence: 1 });
    assert.ok(bufContains(buf, 'DELIVERY'));
  });

  test('swiggy source overrides orderType', () => {
    const buf = buildEscPosKOT({ ...baseOrder, source: 'swiggy', orderType: 'delivery' }, sampleRestaurant, { sequence: 1 });
    assert.ok(bufContains(buf, 'SWIGGY'));
  });

  test('room service via tableType=room', () => {
    const buf = buildEscPosKOT({ ...baseOrder, tableType: 'room' }, sampleRestaurant, { sequence: 1 });
    assert.ok(bufContains(buf, 'ROOM SERVICE'));
  });

  test('classic bill template: KOT leads with the daily token, not ORD-XXXX — same number the bill shows', () => {
    const classicRestaurant = { ...sampleRestaurant, settings: { billLayout: { template: 'classic' } } };
    const buf = buildEscPosKOT(baseOrder, classicRestaurant, { sequence: 1 });
    assert.ok(bufContains(buf, 'Token #42'));
    assert.ok(!bufContains(buf, 'ORD-0142'));
  });

  test('classic template with a round 2 continue-order line still shows the round suffix', () => {
    const classicRestaurant = { ...sampleRestaurant, settings: { billLayout: { template: 'classic' } } };
    const buf = buildEscPosKOT({ ...baseOrder, roundSeq: 2 }, classicRestaurant, { sequence: 1 });
    assert.ok(bufContains(buf, 'Token #42 - Round 2'));
  });

  test('classic template but a legacy order with no tokenNumber falls back to ORD-XXXX', () => {
    const classicRestaurant = { ...sampleRestaurant, settings: { billLayout: { template: 'classic' } } };
    const buf = buildEscPosKOT({ ...baseOrder, tokenNumber: null }, classicRestaurant, { sequence: 1 });
    assert.ok(bufContains(buf, 'ORD-0142'));
  });

  test('non-classic outlets keep showing ORD-XXXX on the header AND Token # in the meta line (unchanged)', () => {
    const buf = buildEscPosKOT(baseOrder, sampleRestaurant, { sequence: 1 });
    assert.ok(bufContains(buf, 'ORD-0142'));
    assert.ok(bufContains(buf, 'Token #42'));
  });

  // Takeaway: the header calls it out and the channel line stops saying COUNTER,
  // matching the bill, which has labelled these "TAKE AWAY" since printer.service.js.
  test('takeaway order renders ** TAKEAWAY KOT ** header', () => {
    const buf = buildEscPosKOT({ ...baseOrder, orderType: 'counter', isTakeaway: true }, sampleRestaurant, { sequence: 1 });
    assert.ok(bufContains(buf, '** TAKEAWAY KOT **'));
  });

  test('takeaway order renders TAKEAWAY channel, not COUNTER', () => {
    const buf = buildEscPosKOT({ ...baseOrder, orderType: 'counter', isTakeaway: true }, sampleRestaurant, { sequence: 1 });
    assert.ok(bufContains(buf, '\nTAKEAWAY\n'));
    assert.ok(!bufContains(buf, '\nCOUNTER\n'));
  });

  test('counter order that is not takeaway keeps ** KOT ** and COUNTER', () => {
    const buf = buildEscPosKOT({ ...baseOrder, orderType: 'counter', isTakeaway: false }, sampleRestaurant, { sequence: 1 });
    assert.ok(bufContains(buf, '** KOT **'));
    assert.ok(!bufContains(buf, 'TAKEAWAY'));
    assert.ok(bufContains(buf, '\nCOUNTER\n'));
  });

  test('swiggy order flagged takeaway still renders SWIGGY channel', () => {
    const buf = buildEscPosKOT({ ...baseOrder, source: 'swiggy', isTakeaway: true }, sampleRestaurant, { sequence: 1 });
    assert.ok(bufContains(buf, '\nSWIGGY\n'));
    assert.ok(!bufContains(buf, '\nTAKEAWAY\n'));
  });

  test('special instructions appear uppercased and wrapped', () => {
    const buf = buildEscPosKOT(baseOrder, sampleRestaurant, { sequence: 1 });
    assert.ok(bufContains(buf, '>> NO ONIONS <<'));
  });

  test('station tag appears next to item', () => {
    const buf = buildEscPosKOT(baseOrder, sampleRestaurant, { sequence: 1 });
    assert.ok(bufContains(buf, '[TANDOOR]'));
    assert.ok(bufContains(buf, '[BAR]'));
  });

  test('REPRINT header on isReprint=true', () => {
    const buf = buildEscPosKOT(baseOrder, sampleRestaurant, { sequence: 2, isReprint: true });
    assert.ok(bufContains(buf, 'REPRINT'));
  });

  test('NO prices, totals, or GST appear in output', () => {
    const buf = buildEscPosKOT(baseOrder, sampleRestaurant, { sequence: 1 });
    assert.ok(!bufContains(buf, 'TOTAL'));
    assert.ok(!bufContains(buf, 'GST'));
    assert.ok(!bufContains(buf, 'Subtotal'));
  });

  test('explicit items override (used by reprint)', () => {
    const snapshot = [{ name: 'Coffee', quantity: 1 }];
    const buf = buildEscPosKOT(baseOrder, sampleRestaurant, { sequence: 1, items: snapshot });
    assert.ok(bufContains(buf, 'Coffee'));
    assert.ok(!bufContains(buf, 'Paneer Tikka'));
  });

  // TokenTabSheet's "Name or note (e.g. blue shirt)" field (~line 101) saves onto
  // order.customerName, but the KOT header never printed it — a Flash token opened
  // with a note had no way for the kitchen to see it.
  test('customerName (Flash token "Name or note") prints as a "For:" header line', () => {
    const buf = buildEscPosKOT({ ...baseOrder, customerName: 'Blue shirt' }, sampleRestaurant, { sequence: 1 });
    assert.ok(bufContains(buf, 'For: Blue shirt'));
  });

  test('no customerName set → no "For:" line at all', () => {
    const buf = buildEscPosKOT(baseOrder, sampleRestaurant, { sequence: 1 });
    assert.ok(!bufContains(buf, 'For:'));
  });

  test('a customerName longer than the slip width is truncated, not wrapped', () => {
    const longName = 'A'.repeat(60);
    const buf = buildEscPosKOT({ ...baseOrder, customerName: longName }, sampleRestaurant, { sequence: 1 });
    // 58mm paper = 32 cols; "For: " is 5 chars, so at most 27 of the A's should print.
    assert.ok(!bufContains(buf, 'A'.repeat(28)));
    assert.ok(bufContains(buf, 'For: ' + 'A'.repeat(27)));
  });

  test('total items count printed', () => {
    const buf = buildEscPosKOT(baseOrder, sampleRestaurant, { sequence: 1 });
    // 2 + 1 + 3 = 6 total items
    assert.ok(bufContains(buf, 'Total items: 6'));
  });

  test('buildEscPosKOT: time renders in restaurant timezone, not server local', () => {
    // 2026-05-01T09:02:00Z = 14:32 IST (UTC+5:30)
    const order = { ...baseOrder, createdAt: new Date('2026-05-01T09:02:00Z') };
    const istRestaurant = { ...sampleRestaurant, settings: { timezone: 'Asia/Kolkata' } };
    const buf = buildEscPosKOT(order, istRestaurant, { sequence: 1 });
    assert.ok(bufContains(buf, '14:32'), 'expected IST time 14:32 on slip');
  });

  test('buildEscPosKOT: time falls back to Asia/Kolkata when restaurant has no timezone', () => {
    const order = { ...baseOrder, createdAt: new Date('2026-05-01T09:02:00Z') };
    const buf = buildEscPosKOT(order, sampleRestaurant, { sequence: 1 });
    assert.ok(bufContains(buf, '14:32'), 'expected IST default 14:32 on slip');
  });

  test('buildEscPosKOT: item line + station tag never exceed 32 chars on 58mm paper', () => {
    const longOrder = {
      ...baseOrder,
      items: [
        { name: 'Super Long Cheese Pizza Margherita Special', quantity: 1, stationName: 'Tandoor' },
      ],
    };
    const buf = buildEscPosKOT(longOrder, sampleRestaurant, { sequence: 1 });
    // The item name is capped via Math.max(8, 32 - prefix - tag) to fit 58mm width.
    // prefix = "1x " (3 chars), tag = "  [TANDOOR]" (11 chars), so name max = 32 - 3 - 11 = 18 chars.
    // Total visible line: 3 + 18 + 11 = 32 chars (plus ESC/POS control codes interspersed).
    // We count bytes directly from the buffer, extracting only printable ASCII (0x20-0x7E).
    let col = 0;
    let inLine = false;
    for (let i = 0; i < buf.length; i++) {
      const byte = buf[i];
      // Start of item line: when we see '1' (0x31) coming after non-ASCII context.
      if (!inLine && byte === 0x31 && i > 0 && buf[i - 1] < 0x20) {
        inLine = true;
      }
      // End of item line: newline (0x0A).
      if (inLine && byte === 0x0A) {
        break;
      }
      // Count printable ASCII columns while in the item line.
      if (inLine && byte >= 0x20 && byte <= 0x7E) {
        col++;
      }
    }
    // 58mm thermal width = 32 columns max.
    assert.ok(col <= 32, `expected <= 32 columns in item line, got ${col}`);
  });
});

describe('buildEscPosKOTSample', () => {
  test('buildEscPosKOTSample: returns a non-empty Buffer with two demo items', () => {
    const buf = buildEscPosKOTSample({ name: 'Sample Cafe', settings: {} });
    assert.ok(Buffer.isBuffer(buf));
    assert.ok(buf.length > 50);
    assert.ok(bufContains(buf, '** KOT **'));
    assert.ok(bufContains(buf, 'Sample Cafe'));
    assert.ok(bufContains(buf, 'Total items:'));
  });
});
