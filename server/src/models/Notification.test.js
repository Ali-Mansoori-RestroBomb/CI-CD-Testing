import { test } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Notification from './Notification.js';

test('Notification model: defaults + enums', async () => {
  const mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  const rid = new mongoose.Types.ObjectId();
  const n = await Notification.create({ restaurantId: rid, type: 'bill_asked', title: 'Bill — T5', severity: 'high' });
  assert.equal(n.status, 'unread');
  assert.ok(n.createdAt instanceof Date);
  await assert.rejects(Notification.create({ restaurantId: rid, type: 'nope', title: 'x' }));
  await mongoose.disconnect(); await mongod.stop();
});
