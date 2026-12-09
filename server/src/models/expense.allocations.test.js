import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Expense;
before(async () => {
  mongod = await MongoMemoryServer.create({ binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined } });
  await mongoose.connect(mongod.getUri(), { dbName: 'expenseAlloc' });
  Expense = (await import('./Expense.js')).default;
});
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

describe('Expense.invoiceAllocations', () => {
  it('defaults to empty and stores invoice allocations', async () => {
    const base = { restaurantId: new mongoose.Types.ObjectId(), type: 'expense', amount: 500, paymentMode: 'upi' };
    const a = await Expense.create(base);
    assert.deepEqual(a.toObject().invoiceAllocations, []);
    const inv = new mongoose.Types.ObjectId();
    const b = await Expense.create({ ...base, invoiceAllocations: [{ invoiceId: inv, amount: 300 }] });
    assert.equal(String(b.invoiceAllocations[0].invoiceId), String(inv));
    assert.equal(b.invoiceAllocations[0].amount, 300);
  });
  it('refuses a non-positive allocation and points poId at v2 purchase orders', async () => {
    const base = { restaurantId: new mongoose.Types.ObjectId(), type: 'expense', amount: 500, paymentMode: 'upi' };
    await assert.rejects(Expense.create({ ...base, invoiceAllocations: [{ invoiceId: new mongoose.Types.ObjectId(), amount: 0 }] }));
    assert.equal(Expense.schema.path('poId').options.ref, 'PurchaseOrderV2');
  });
});
