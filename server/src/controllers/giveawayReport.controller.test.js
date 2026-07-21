import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mem, Order, Restaurant, getGiveawayReport;
function mockRes() { return { statusCode: 200, body: null, status(c){this.statusCode=c;return this;}, json(b){this.body=b;return this;} }; }
const todayKolkata = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri());
  ({ default: Order } = await import('../models/Order.js'));
  ({ default: Restaurant } = await import('../models/Restaurant.js'));
  ({ getGiveawayReport } = await import('./giveawayReport.controller.js'));
});
after(async () => { await mongoose.disconnect(); await mem.stop(); });
beforeEach(async () => { for (const c of Object.values(mongoose.connection.collections)) await c.deleteMany({}); });

describe('getGiveawayReport', () => {
  it('403s when the caller is not the restaurant owner', async () => {
    const res = mockRes();
    await getGiveawayReport({ params: { restaurantId: String(new mongoose.Types.ObjectId()) }, user: { restaurantId: String(new mongoose.Types.ObjectId()) }, query: {} }, res, (e) => { if (e) throw e; });
    assert.equal(res.statusCode, 403);
  });

  it('returns the give-away breakdown for the resolved window', async () => {
    const r = await Restaurant.create({ name: 'Cafe', owner: { name: 'O', email: 'o@x.c', phone: '1', passwordHash: 'h' }, segment: 'cafe' });
    const rid = r._id, ridStr = String(rid);
    await Order.create({ restaurantId: rid, orderNumber: 'I1', orderType: 'counter', total: 0, status: 'served', createdAt: new Date(), internal: { isInternal: true, reason: 'staff_meal', staffId: new mongoose.Types.ObjectId(), staffName: 'Ramesh', costValue: 40, menuValue: 90 }, items: [{ name: 'Samosa', quantity: 1, price: 90 }] });
    const res = mockRes();
    await getGiveawayReport({ params: { restaurantId: ridStr }, user: { restaurantId: ridStr }, query: { preset: 'today' } }, res, (e) => { if (e) throw e; });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.total.count, 1);
    assert.equal(res.body.byDish[0].name, 'Samosa');
    assert.equal(res.body.range.from, todayKolkata());
  });

  it('400s on an invalid preset', async () => {
    const r = await Restaurant.create({ name: 'Cafe', owner: { name: 'O', email: 'o@x.c', phone: '1', passwordHash: 'h' }, segment: 'cafe' });
    const ridStr = String(r._id);
    const res = mockRes();
    await getGiveawayReport({ params: { restaurantId: ridStr }, user: { restaurantId: ridStr }, query: { preset: 'nonsense' } }, res, (e) => { if (e) throw e; });
    assert.equal(res.statusCode, 400);
  });
});
