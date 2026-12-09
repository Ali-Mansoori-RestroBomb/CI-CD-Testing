import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Restaurant from '../../../../models/Restaurant.js';
import { updateRestaurant } from '../../../../controllers/superadmin.controller.js';

describe('F6 — posVoiceGuestAssist flag', () => {
  let mem;
  before(async () => { mem = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } }); await mongoose.connect(mem.getUri()); });
  after(async () => { await mongoose.disconnect(); await mem.stop(); });

  const make = (n) => Restaurant.create({ name: `GA ${n}`, owner: { name: 'O', email: `ga${n}@t.com`, phone: '1', passwordHash: 'h' }, segment: 'restro' });

  it('defaults to off', async () => {
    assert.equal((await make(1)).flags.posVoiceGuestAssist, false);
  });

  it('cannot be switched on from the superadmin dashboard', async () => {
    const r = await make(2);
    const req = { params: { id: String(r._id) }, body: { flags: { posVoiceGuestAssist: true } }, user: { role: 'root' } };
    const res = { status() { return this; }, json() { return this; } };
    await updateRestaurant(req, res, () => {});
    assert.equal((await Restaurant.findById(r._id).lean()).flags.posVoiceGuestAssist, false);
  });
});
