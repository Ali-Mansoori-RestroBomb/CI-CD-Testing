/**
 * computeDiscountBreakdown — every rupee discounted, split by how it was given.
 *
 * Run:
 *   cd server && MONGOMS_ARCH=arm64 node --test --test-timeout=60000 \
 *     src/utils/discountBreakdown.test.js
 */
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mem, Order, Offer, computeDiscountBreakdown, computeDiscountReport;
const rid = () => new mongoose.Types.ObjectId();
const at = (d, h = 6) => new Date(`2026-07-${String(d).padStart(2, '0')}T${String(h).padStart(2, '0')}:00:00.000Z`);
const WINDOW = { start: at(1), end: at(28) };

before(async () => {
  mem = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mem.getUri());
  ({ default: Order } = await import('../models/Order.js'));
  ({ default: Offer } = await import('../models/Offer.js'));
  ({ computeDiscountBreakdown } = await import('./discountBreakdown.js'));
  ({ computeDiscountReport } = await import('./discountReport.js'));
});
after(async () => { await mongoose.disconnect(); await mem.stop(); });
beforeEach(async () => { for (const c of Object.values(mongoose.connection.collections)) await c.deleteMany({}); });

let n = 0;
const mkOrder = (restaurantId, extra) => Order.create({
  restaurantId, orderNumber: `ORD-${++n}`, orderType: 'counter', tableType: 'counter',
  status: 'served', items: [{ name: 'Chai', price: 100, quantity: 1 }], total: 500,
  createdAt: at(10), ...extra,
});

const rowFor = (rows, label) => rows.find((r) => r.label === label);

describe('computeDiscountBreakdown', () => {
  it('splits one order carrying an offer, a combo and a manual discount into three rows', async () => {
    const r = rid();
    const offer = await Offer.create({ restaurantId: r, label: 'FLAT50', code: 'FLAT50', type: 'fixed', value: 50, isActive: true, startAt: at(1), endAt: at(28) });
    const combo = await Offer.create({ restaurantId: r, label: 'Chai+Samosa', type: 'combo', isActive: true, startAt: at(1), endAt: at(28) });
    await mkOrder(r, {
      discountAmount: 100,
      appliedOffer: { offerId: offer._id, code: 'FLAT50', label: 'FLAT50', discountAmount: 50 },
      appliedCombos: [{ offerId: combo._id, label: 'Chai+Samosa', discountAmount: 30 }],
      manualDiscount: { name: 'Staff discount', discountType: 'fixed', value: 20, amount: 20 },
    });

    const rows = await computeDiscountBreakdown(r, WINDOW);
    assert.equal(rows.length, 3);
    assert.equal(rowFor(rows, 'FLAT50').discountGiven, 50);
    assert.equal(rowFor(rows, 'FLAT50').kind, 'offer');
    assert.equal(rowFor(rows, 'Combo: Chai+Samosa').discountGiven, 30);
    assert.equal(rowFor(rows, 'Combo: Chai+Samosa').kind, 'combo');
    // the remainder is the manual part — never derived from manualDiscount.value
    assert.equal(rowFor(rows, 'Staff discount').discountGiven, 20);
    assert.equal(rowFor(rows, 'Staff discount').kind, 'manual');

    // the buckets partition discountAmount exactly
    assert.equal(rows.reduce((s, x) => s + x.discountGiven, 0), 100);
    // revenue is shared by a bill that used more than one mechanism
    rows.forEach((x) => assert.equal(x.revenue, 500));
  });

  it('groups repeat use of the same offer and counts redemptions', async () => {
    const r = rid();
    const offer = await Offer.create({ restaurantId: r, label: 'FLAT50', code: 'FLAT50', type: 'fixed', value: 50, isActive: true, startAt: at(1), endAt: at(28) });
    const applied = { offerId: offer._id, code: 'FLAT50', label: 'FLAT50', discountAmount: 50 };
    await mkOrder(r, { discountAmount: 50, appliedOffer: applied });
    await mkOrder(r, { discountAmount: 50, appliedOffer: applied });

    const rows = await computeDiscountBreakdown(r, WINDOW);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].redemptions, 2);
    assert.equal(rows[0].discountGiven, 100);
    assert.equal(rows[0].revenue, 1000);
  });

  it('reports a 100% free bill under its manual discount name with zero revenue', async () => {
    const r = rid();
    await mkOrder(r, {
      total: 0, discountAmount: 540,
      manualDiscount: { name: '90th Customer — FREE', discountType: 'percentage', value: 100 },
    });

    const rows = await computeDiscountBreakdown(r, WINDOW);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].label, '90th Customer — FREE');
    assert.equal(rows[0].kind, 'manual');
    assert.equal(rows[0].discountGiven, 540);
    assert.equal(rows[0].revenue, 0);
  });

  it('labels an unnamed manual discount rather than dropping the money', async () => {
    const r = rid();
    await mkOrder(r, { discountAmount: 75 });   // discounted, no offer/combo/name
    const rows = await computeDiscountBreakdown(r, WINDOW);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].kind, 'manual');
    assert.equal(rows[0].discountGiven, 75);
    assert.ok(rows[0].label, 'a row must carry some label');
  });

  it('ignores cancelled and rejected orders, and orders outside the window', async () => {
    const r = rid();
    await mkOrder(r, { discountAmount: 100, status: 'cancelled', manualDiscount: { name: 'Void me' } });
    await mkOrder(r, { discountAmount: 100, status: 'rejected', manualDiscount: { name: 'Void me' } });
    await mkOrder(r, { discountAmount: 100, createdAt: at(29), manualDiscount: { name: 'After window' } });
    await mkOrder(r, { discountAmount: 100, createdAt: new Date('2026-06-30T06:00:00.000Z'), manualDiscount: { name: 'Before window' } });
    await mkOrder(r, { discountAmount: 40, manualDiscount: { name: 'Keep me' } });

    const rows = await computeDiscountBreakdown(r, WINDOW);
    assert.deepEqual(rows.map((x) => x.label), ['Keep me']);
    assert.equal(rows[0].discountGiven, 40);
  });

  it('scales the parts down when they exceed the recorded discount', async () => {
    const r = rid();
    const offer = await Offer.create({ restaurantId: r, label: 'BIG', type: 'fixed', value: 200, isActive: true, startAt: at(1), endAt: at(28) });
    await mkOrder(r, {
      discountAmount: 50,                                     // less than the offer part
      appliedOffer: { offerId: offer._id, label: 'BIG', discountAmount: 200 },
    });
    const rows = await computeDiscountBreakdown(r, WINDOW);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].discountGiven, 50, 'clamped to the money actually forgone');
    assert.equal(rows.find((x) => x.kind === 'manual'), undefined, 'no phantom manual row');
  });

  // Production shape: a combo bill stamps BOTH appliedOffer and appliedCombos for the same
  // offer. Counting both unscaled inflated the report (9 Teas July: 10,957 vs 10,406).
  it('does not double-count a combo stamped as both appliedOffer and appliedCombos', async () => {
    const r = rid();
    const combo = await Offer.create({ restaurantId: r, label: 'Burger+Fries', type: 'combo', isActive: true, startAt: at(1), endAt: at(28) });
    await mkOrder(r, {
      discountAmount: 60,
      appliedOffer: { offerId: combo._id, label: 'Burger+Fries', discountAmount: 60 },
      appliedCombos: [{ offerId: combo._id, label: 'Burger+Fries', discountAmount: 60 }],
    });

    const rows = await computeDiscountBreakdown(r, WINDOW);
    assert.equal(rows.reduce((s, x) => s + x.discountGiven, 0), 60, 'the bill gave away 60, not 120');
    assert.equal(rows.find((x) => x.kind === 'manual'), undefined);
  });

  it('totals to the same rupees as the Master Register discounts panel', async () => {
    const r = rid();
    const offer = await Offer.create({ restaurantId: r, label: 'FLAT50', type: 'fixed', value: 50, isActive: true, startAt: at(1), endAt: at(28) });
    await mkOrder(r, { discountAmount: 50, appliedOffer: { offerId: offer._id, label: 'FLAT50', discountAmount: 50 } });
    await mkOrder(r, { discountAmount: 120, manualDiscount: { name: 'Owner comp' } });
    await mkOrder(r, { discountAmount: 30, appliedCombos: [{ offerId: offer._id, label: 'C', discountAmount: 30 }] });
    await mkOrder(r, { discountAmount: 0 });
    await mkOrder(r, { discountAmount: 999, status: 'cancelled' });

    const rows = await computeDiscountBreakdown(r, WINDOW);
    const mine = rows.reduce((s, x) => s + x.discountGiven, 0);
    const { discountTotal } = await computeDiscountReport(r, WINDOW);
    assert.equal(mine, discountTotal);
  });

  it('returns an empty list for a window with no discounts', async () => {
    const r = rid();
    await mkOrder(r, { discountAmount: 0 });
    assert.deepEqual(await computeDiscountBreakdown(r, WINDOW), []);
  });
});
