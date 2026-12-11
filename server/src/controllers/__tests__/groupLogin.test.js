import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import RestaurantGroup from '../../models/RestaurantGroup.js';
import { hashPassword } from '../../services/auth.service.js';
import { createOwnerRow } from '../../services/groupOwner.service.js';
import { login } from '../auth.controller.js';

process.env.JWT_SECRET = process.env.JWT_SECRET || 'x'.repeat(40);
let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

function mkRes() {
  return { code: 200, body: null, cookies: [],
    status(c){ this.code = c; return this; },
    json(b){ this.body = b; return this; },
    cookie(...a){ this.cookies.push(a); return this; },
    clearCookie(){ return this; } };
}

test('group owner logs in and gets a group_owner token payload', async () => {
  const g = await RestaurantGroup.create({ name: 'Kebab Co' });
  await createOwnerRow({ groupId: g._id, name: 'G', email: 'group@x.com', passwordHash: await hashPassword('secret12') });
  const req = { body: { email: 'group@x.com', password: 'secret12', role: 'owner' }, headers: {}, ip: '1.1.1.1' };
  const res = mkRes();
  await login(req, res, (e) => { throw e; });
  assert.equal(res.code, 200);
  assert.equal(res.body.user.role, 'group_owner');
  assert.equal(String(res.body.user.groupId), String(g._id));
  assert.equal(res.body.kind, 'group');
});
