import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Restaurant from './Restaurant.js';

let mongo;
before(async () => { mongo = await MongoMemoryServer.create(); await mongoose.connect(mongo.getUri()); });
after(async () => { await mongoose.disconnect(); await mongo.stop(); });

const owner = { name: 'O', email: 'e', phone: '1', passwordHash: 'h' };

describe('settings.selfOrderQr', () => {
  it('defaults paymentMode to counter', async () => {
    const r = await Restaurant.create({ name: 'S', owner: { ...owner, email: 's1@x.com' } });
    assert.equal(r.settings.selfOrderQr.paymentMode, 'counter');
  });
  it('rejects an invalid paymentMode', async () => {
    const r = new Restaurant({ name: 'S', owner: { ...owner, email: 's2@x.com' }, settings: { selfOrderQr: { paymentMode: 'crypto' } } });
    await assert.rejects(() => r.validate());
  });
});
