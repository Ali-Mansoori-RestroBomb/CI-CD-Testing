import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mem, Order, MenuItem, getDishes;
before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri());
  ({ default: Order } = await import('../models/Order.js'));
  ({ default: MenuItem } = await import('../models/MenuItem.js'));
  await import('../models/Restaurant.js');
  ({ getDishes } = await import('./analytics.controller.js'));
});
after(async () => { await mongoose.disconnect(); await mem.stop(); });
beforeEach(async () => { await Promise.all([Order.deleteMany({}), MenuItem.deleteMany({})]); });
function mockRes() { return { statusCode: 200, body: null, status(c){this.statusCode=c;return this;}, json(b){this.body=b;return this;} }; }
/**
 * tokenNumber + tokenMintedAt explicit: a bill lands on the business day of its
 * TOKEN, and left unset the pre-save hook stamps that with the real clock —
 * filing a back-dated fixture under whatever day the suite runs.
 */
let __tok = 0;
async function ord(rid, name, qty, iso) {
  const at = new Date(iso);
  return Order.create({ restaurantId: rid, orderType: 'counter', total: qty * 100, status: 'served', createdAt: at, tokenNumber: ++__tok, tokenMintedAt: at, payment: { status: 'paid', paidAt: at }, items: [{ name, quantity: qty, price: 100 }] });
}

describe('getDishes movers', () => {
  it('multi-day → mode change, up shows % vs comparison', async () => {
    const rid = new mongoose.Types.ObjectId();
    await ord(rid, 'Cold Brew', 10, '2026-07-02T10:00:00Z'); // current
    await ord(rid, 'Cold Brew', 4, '2026-06-28T10:00:00Z');  // comparison → +150%
    const req = { params: { restaurantId: String(rid) }, user: { restaurantId: String(rid), role: 'owner' }, query: { from: '2026-07-01', to: '2026-07-07' } };
    const res = mockRes();
    await getDishes(req, res, (e) => { if (e) throw e; });
    assert.ok(res.body.movers, 'has movers');
    assert.equal(res.body.movers.mode, 'change');
    const cb = res.body.movers.up.find((x) => x.name === 'Cold Brew');
    assert.ok(cb && cb.pct >= 100, `expected a big +% for Cold Brew, got ${JSON.stringify(cb)}`);
  });

  it('single-day → mode count, up = top by qty', async () => {
    const rid = new mongoose.Types.ObjectId();
    await ord(rid, 'Latte', 8, '2026-07-05T10:00:00Z');
    await ord(rid, 'Tea', 2, '2026-07-05T11:00:00Z');
    const req = { params: { restaurantId: String(rid) }, user: { restaurantId: String(rid), role: 'owner' }, query: { from: '2026-07-05', to: '2026-07-05' } };
    const res = mockRes();
    await getDishes(req, res, (e) => { if (e) throw e; });
    assert.equal(res.body.movers.mode, 'count');
    assert.equal(res.body.movers.up[0].name, 'Latte');
    assert.equal(res.body.movers.up[0].qty, 8);
  });
});
