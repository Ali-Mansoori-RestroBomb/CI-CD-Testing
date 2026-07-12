import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Restaurant from '../models/Restaurant.js';
import Table from '../models/Table.js';
import { getSelfOrderQr } from './selfOrderQr.controller.js';

let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

function mockRes() {
  return { statusCode: 200, body: null, headers: {}, status(c){this.statusCode=c;return this;}, json(b){this.body=b;return this;}, set(){return this;}, send(b){this.body=b;return this;} };
}

test('getSelfOrderQr returns payload and creates the counter table', async () => {
  const r = await Restaurant.create({ name: 'K', slug: `k-${Date.now()}`, owner: { name: 'O', email: `o_${Date.now()}@t.co`, phone: '9990001111', passwordHash: 'x' } });
  const res = mockRes();
  await getSelfOrderQr({ user: { restaurantId: String(r._id) } }, res, (e) => { if (e) throw e; });
  assert.match(res.body.url, /\/counter\//);
  assert.ok(res.body.pngDataUrl.startsWith('data:image/png'));
  assert.ok(await Table.findOne({ restaurantId: r._id, tableType: 'counter' }));
});
