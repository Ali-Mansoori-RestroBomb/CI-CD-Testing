import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mem, Staff, listNames;
before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri());
  ({ default: Staff } = await import('../models/Staff.js'));
  ({ listNames } = await import('./staff.controller.js'));
});
after(async () => { await mongoose.disconnect(); await mem.stop(); });
beforeEach(async () => { await Staff.deleteMany({}); });
function mockRes() { return { statusCode: 200, body: null, status(c){this.statusCode=c;return this;}, json(b){this.body=b;return this;} }; }

describe('listNames', () => {
  it('returns active staff id+name+role', async () => {
    const rid = new mongoose.Types.ObjectId();
    await Staff.create({ restaurantId: rid, name: 'Ramesh', role: 'kitchen', isActive: true, email: 'ramesh@example.com', passwordHash: 'x' });
    await Staff.create({ restaurantId: rid, name: 'Gone', role: 'cashier', isActive: false, email: 'gone@example.com', passwordHash: 'x' });
    const res = mockRes();
    await listNames({ params: { restaurantId: String(rid) }, user: { restaurantId: String(rid) } }, res, (e) => { if (e) throw e; });
    assert.equal(res.body.length, 1);
    assert.equal(res.body[0].name, 'Ramesh');
  });
});
