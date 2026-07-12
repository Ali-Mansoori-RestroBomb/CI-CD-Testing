import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Table from '../models/Table.js';
import { getOrCreateCounterTable, getSelfOrderQrPayload, generateSelfOrderQRPdf } from './qr.service.js';

let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

test('getOrCreateCounterTable creates exactly one counter table and reuses it', async () => {
  const rid = new mongoose.Types.ObjectId();
  const t1 = await getOrCreateCounterTable(rid);
  assert.equal(t1.tableType, 'counter');
  assert.ok(t1.qrToken);
  const t2 = await getOrCreateCounterTable(rid);
  assert.equal(String(t1._id), String(t2._id));
  assert.equal(await Table.countDocuments({ restaurantId: rid, tableType: 'counter' }), 1);
});

test('getSelfOrderQrPayload returns the counter url + a png data url', async () => {
  const rid = new mongoose.Types.ObjectId();
  const { url, pngDataUrl } = await getSelfOrderQrPayload({ _id: rid, slug: null });
  assert.match(url, new RegExp(`/r/${rid}/counter/`));
  assert.ok(pngDataUrl.startsWith('data:image/png;base64,'));
});

test('generateSelfOrderQRPdf returns a PDF buffer', async () => {
  const rid = new mongoose.Types.ObjectId();
  const buf = await generateSelfOrderQRPdf({ _id: rid, name: 'Sip & Kush', slug: null });
  assert.ok(Buffer.isBuffer(buf) && buf.length > 100);
  assert.equal(buf.subarray(0, 5).toString(), '%PDF-');
});
