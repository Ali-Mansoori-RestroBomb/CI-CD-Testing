import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Restaurant from '../../models/Restaurant.js';
import { forEachBranch } from '../groupFanout.js';

let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

async function mkResto(name) {
  return Restaurant.create({ name, city: 'Mumbai', owner: { name: 'o', email: `${name}${Date.now()}@x.com`, phone: '1', passwordHash: 'h' } });
}

test('runs fn per branch and returns values', async () => {
  const a = await mkResto('A'); const b = await mkResto('B');
  const group = { branches: [{ restaurantId: a._id, access: 'full' }, { restaurantId: b._id, access: 'view' }] };
  const out = await forEachBranch(group, async (r) => r.name.toLowerCase());
  assert.equal(out.length, 2);
  assert.deepEqual(out.map((x) => x.value).sort(), ['a', 'b']);
  assert.ok(out.every((x) => 'city' in x));
});

test('a throwing branch degrades to error without failing others', async () => {
  const a = await mkResto('A'); const b = await mkResto('B');
  const group = { branches: [{ restaurantId: a._id, access: 'full' }, { restaurantId: b._id, access: 'full' }] };
  const out = await forEachBranch(group, async (r) => { if (r.name === 'A') throw new Error('boom'); return 1; });
  const byName = Object.fromEntries(out.map((x) => [x.name, x]));
  assert.match(byName.A.error, /boom/);
  assert.equal(byName.B.value, 1);
});

test('writesOnly skips view-only branches', async () => {
  const a = await mkResto('A'); const b = await mkResto('B');
  const group = { branches: [{ restaurantId: a._id, access: 'full' }, { restaurantId: b._id, access: 'view' }] };
  let ran = 0;
  const out = await forEachBranch(group, async () => { ran += 1; return 'ok'; }, { writesOnly: true });
  assert.equal(ran, 1);
  const byName = Object.fromEntries(out.map((x) => [x.name, x]));
  assert.equal(byName.A.value, 'ok');
  assert.equal(byName.B.skipped, 'view-only');
});
