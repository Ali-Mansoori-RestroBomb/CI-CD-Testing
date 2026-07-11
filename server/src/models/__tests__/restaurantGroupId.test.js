import { test } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import Restaurant from '../Restaurant.js';

test('Restaurant has a groupId path defaulting to null', () => {
  const path = Restaurant.schema.path('groupId');
  assert.ok(path, 'groupId path exists');
  assert.equal(path.instance, 'ObjectId');
  const r = new Restaurant({
    name: 'B', owner: { name: 'o', email: 'o@x.com', phone: '9', passwordHash: 'h' },
  });
  assert.equal(r.groupId, null);
});
