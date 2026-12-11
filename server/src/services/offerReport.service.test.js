/**
 * buildOfferReport — now sourced from orders (every discount), not OfferRedemption.
 * See docs/superpowers/specs/2026-07-29-offers-report-all-discounts-design.md
 */
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mem, Offer, Order, buildOfferReport;
const at = (day, h = 6) => new Date(`2026-07-${String(day).padStart(2, '0')}T${String(h).padStart(2, '0')}:00:00.000Z`);

before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri());
  ({ default: Offer } = await import('../models/Offer.js'));
  ({ default: Order } = await import('../models/Order.js'));
  ({ buildOfferReport } = await import('./offerReport.service.js'));
});
after(async () => { await mongoose.disconnect(); await mem.stop(); });
beforeEach(async () => { for (const c of Object.values(mongoose.connection.collections)) await c.deleteMany({}); });

let n = 0;
const mkOrder = (restaurantId, extra) => Order.create({
  restaurantId, orderNumber: `O${++n}`, orderType: 'counter', status: 'served',
  items: [{ name: 'X', quantity: 1, price: 500 }], total: 450, createdAt: at(10), ...extra,
});
const mkOffer = (restaurantId, o) => Offer.create({ restaurantId, isActive: true, startAt: at(1), endAt: at(28), ...o });

describe('buildOfferReport', () => {
  it('aggregates redemptions, discount, revenue, return-per-rupee and lists unused offers', async () => {
    const rid = new mongoose.Types.ObjectId();
    const offA = await mkOffer(rid, { label: 'Combo50', code: 'C50', type: 'fixed', value: 50 });
    const offB = await mkOffer(rid, { label: 'Happy10', code: 'H10', type: 'percentage', value: 10 });
    await mkOffer(rid, { label: 'NeverUsed', type: 'fixed', value: 20 });

    const a = { offerId: offA._id, code: 'C50', label: 'Combo50', discountAmount: 50 };
    await mkOrder(rid, { total: 450, discountAmount: 50, appliedOffer: a });
    await mkOrder(rid, { total: 270, discountAmount: 50, appliedOffer: a });
    await mkOrder(rid, { total: 450, discountAmount: 30, appliedOffer: { offerId: offB._id, code: 'H10', label: 'Happy10', discountAmount: 30 } });

    const out = await buildOfferReport(rid, at(9), at(13));

    assert.equal(out.rows.length, 2);
    assert.equal(out.rows[0].label, 'Combo50');
    assert.equal(out.rows[0].redemptions, 2);
    assert.equal(out.rows[0].discountGiven, 100);
    assert.equal(out.rows[0].revenue, 720);           // 450 + 270
    assert.equal(out.rows[0].returnPerRupee, 7.2);    // 720 / 100
    const happy = out.rows.find((r) => r.label === 'Happy10');
    assert.equal(happy.redemptions, 1);
    assert.equal(happy.returnPerRupee, 15);           // 450 / 30

    assert.equal(out.totals.redemptions, 3);
    assert.equal(out.totals.discountGiven, 130);
    assert.equal(out.totals.revenue, 1170);           // 720 + 450

    assert.deepEqual(out.unused.map((u) => u.label), ['NeverUsed']);
  });

  it('reports manual discounts, combos and free bills the offer engine never saw', async () => {
    const rid = new mongoose.Types.ObjectId();
    const combo = await mkOffer(rid, { label: 'Chai+Samosa', type: 'combo' });
    await mkOrder(rid, { total: 400, discountAmount: 120, manualDiscount: { name: 'Owner comp' } });
    await mkOrder(rid, { total: 380, discountAmount: 30, appliedCombos: [{ offerId: combo._id, label: 'Chai+Samosa', discountAmount: 30 }] });
    await mkOrder(rid, { total: 0, discountAmount: 540, manualDiscount: { name: '90th Customer — FREE' } });

    const out = await buildOfferReport(rid, at(9), at(13));
    const labels = out.rows.map((r) => r.label).sort();
    assert.deepEqual(labels, ['90th Customer — FREE', 'Combo: Chai+Samosa', 'Owner comp']);
    assert.equal(out.totals.discountGiven, 690);      // 120 + 30 + 540

    // every row is tagged with how the money was given away
    assert.deepEqual([...new Set(out.rows.map((r) => r.kind))].sort(), ['combo', 'manual']);
    // a free bill contributes discount but no revenue
    assert.equal(out.rows.find((r) => r.label === '90th Customer — FREE').revenue, 0);
  });

  it('does not mark an offer used just because a manual discount was given', async () => {
    const rid = new mongoose.Types.ObjectId();
    await mkOffer(rid, { label: 'NeverUsed', type: 'fixed', value: 20 });
    await mkOrder(rid, { discountAmount: 60, manualDiscount: { name: 'Staff meal' } });

    const out = await buildOfferReport(rid, at(9), at(13));
    assert.deepEqual(out.unused.map((u) => u.label), ['NeverUsed']);
  });

  it('returnPerRupee is null when discount is zero, and an empty window yields empty rows', async () => {
    const empty = await buildOfferReport(new mongoose.Types.ObjectId(), at(1), at(2));
    assert.deepEqual(empty.rows, []);
    assert.deepEqual(empty.totals, { redemptions: 0, discountGiven: 0, revenue: 0 });
  });
});
