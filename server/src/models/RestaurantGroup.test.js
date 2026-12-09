import { test } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import RestaurantGroup from './RestaurantGroup.js';

test('name is required; the legacy owner is optional', () => {
  const g = new RestaurantGroup({});
  const err = g.validateSync();
  assert.ok(err.errors.name, 'name is required');
  assert.equal(err.errors['owner.email'], undefined, 'the legacy owner is optional');
});

test('branches.access defaults to full and enforces enum', () => {
  const g = new RestaurantGroup({
    name: 'Kebab Co',
    owner: { name: 'A', email: 'a@x.com', phone: '9', passwordHash: 'h' },
    branches: [{ restaurantId: new mongoose.Types.ObjectId() }],
  });
  assert.equal(g.validateSync(), undefined, 'valid doc');
  assert.equal(g.branches[0].access, 'full');

  g.branches.push({ restaurantId: new mongoose.Types.ObjectId(), access: 'nope' });
  const err = g.validateSync();
  assert.ok(err.errors['branches.1.access'], 'access enum enforced');
});

test('isActive defaults to true', () => {
  const g = new RestaurantGroup({
    name: 'X', owner: { name: 'A', email: 'a@x.com', phone: '9', passwordHash: 'h' },
  });
  assert.equal(g.isActive, true);
});
