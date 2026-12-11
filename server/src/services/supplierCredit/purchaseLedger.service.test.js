import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Expense, Supplier, purchaseLedger;
const ing = () => new mongoose.Types.ObjectId();

describe('purchaseLedger', () => {
  const R = new mongoose.Types.ObjectId(); let sup;
  before(async () => {
    mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri());
    Expense = (await import('../../models/Expense.js')).default;
    Supplier = (await import('../../models/Supplier.js')).default;
    ({ purchaseLedger } = await import('./purchaseLedger.service.js'));
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });
  beforeEach(async () => {
    await Promise.all([Expense, Supplier].map((M) => M.deleteMany({})));
    sup = await Supplier.create({ restaurantId: R, name: 'Rohit Milk' });
    const milk = ing();
    const buy = (day, qty, amt, extra = {}) => Expense.create({
      restaurantId: R, supplierId: sup._id, type: 'expense', paymentMode: 'cash', amount: amt,
      occurredAt: new Date(`2026-09-${day}T06:00:00Z`),
      inventoryItems: [{ ingredientId: milk, name: 'Milk', unit: 'litre', quantity: qty, amount: amt }], ...extra,
    });
    await buy('03', 10, 620);              // previous period: 62/litre
    await buy('12', 10, 660);              // this period: 66
    await buy('14', 5, 340, { paymentMode: 'credit', credit: { paidAmount: 0, status: 'unpaid' } }); // 68
    await buy('15', 1, 999, { voided: { isVoided: true } });
    await buy('15', 1, 888, { approval: { status: 'rejected' } });
  });

  const range = { from: new Date('2026-09-10T00:00:00Z'), to: new Date('2026-09-17T00:00:00Z') };

  it('rows with unit price, credit status; voided and rejected excluded', async () => {
    const r = await purchaseLedger({ restaurantIds: [String(R)], ...range });
    assert.equal(r.total, 2);
    const credit = r.rows.find((x) => x.mode === 'credit');
    assert.equal(credit.unitPrice, 68);
    assert.equal(credit.creditStatus, 'unpaid');
    assert.equal(credit.supplierName, 'Rohit Milk');
  });

  it('summary: avg, last, change vs previous period', async () => {
    const r = await purchaseLedger({ restaurantIds: [String(R)], ...range });
    const milk = r.summary[0];
    assert.equal(milk.quantity, 15);
    assert.equal(milk.spend, 1000);
    assert.equal(milk.avgPrice, 66.67);
    assert.equal(milk.lastPrice, 68);
    assert.equal(milk.prevAvgPrice, 62);
    assert.equal(milk.changePct, 7.53);
  });

  it('filters by mode and item', async () => {
    assert.equal((await purchaseLedger({ restaurantIds: [String(R)], ...range, mode: 'credit' })).total, 1);
    assert.equal((await purchaseLedger({ restaurantIds: [String(R)], ...range, item: 'milk' })).total, 2);
    assert.equal((await purchaseLedger({ restaurantIds: [String(R)], ...range, item: 'paneer' })).total, 0);
  });
});
