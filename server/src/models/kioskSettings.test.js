import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Restaurant from './Restaurant.js';

let mongo;
before(async () => { mongo = await MongoMemoryServer.create(); await mongoose.connect(mongo.getUri()); });
after(async () => { await mongoose.disconnect(); await mongo.stop(); });

describe('settings.kiosk', () => {
  it('defaults kiosk config on a new restaurant', async () => {
    const r = await Restaurant.create({ name: 'K', owner: { name: 'O', email: 'k@x.com', phone: '1', passwordHash: 'h' } });
    assert.equal(r.settings.kiosk.enabled, false);
    assert.equal(r.settings.kiosk.paymentMode, 'counter');
    assert.equal(r.settings.kiosk.orderTypes.dineIn, true);
    assert.equal(r.settings.kiosk.autoResetSeconds, 15);
    assert.equal(r.settings.kiosk.exitPinHash ?? null, null);
  });
  it('rejects an invalid paymentMode', async () => {
    const r = new Restaurant({ name: 'K', owner: { name: 'O', email: 'k2@x.com', phone: '1', passwordHash: 'h' }, settings: { kiosk: { paymentMode: 'bitcoin' } } });
    await assert.rejects(() => r.validate());
  });
});
