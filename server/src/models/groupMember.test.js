import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';

import GroupMember from './GroupMember.js';

const gid = new mongoose.Types.ObjectId();

describe('GroupMember', () => {
  // The email-or-phone guard is a pre('validate') hook, and Mongoose does NOT
  // run middleware under validateSync() — so these two use the async form.
  // Asserting it with validateSync would pass vacuously and prove nothing.
  test('needs an email or a phone to be reachable', async () => {
    const m = new GroupMember({ groupId: gid, passwordHash: 'x', title: 'CFO' });
    await assert.rejects(
      () => m.validate(),
      /email or a phone/,
      'expected validation to fail with neither email nor phone'
    );
  });

  test('accepts a phone-only member', async () => {
    const m = new GroupMember({ groupId: gid, passwordHash: 'x', phone: '9876543210' });
    await m.validate();
  });

  test('stores the last 10 digits of a phone', () => {
    const m = new GroupMember({ groupId: gid, passwordHash: 'x', phone: '+91 98765 43210' });
    assert.equal(m.phone, '9876543210');
  });

  test('lowercases email so logins are not case-sensitive', () => {
    const m = new GroupMember({ groupId: gid, passwordHash: 'x', email: 'CFO@NineTeas.com' });
    assert.equal(m.email, 'cfo@nineteas.com');
  });

  test('a branch grant records role, ticks and access', () => {
    const rid = new mongoose.Types.ObjectId();
    const m = new GroupMember({
      groupId: gid, passwordHash: 'x', email: 'a@b.c',
      branches: [{ restaurantId: rid, role: 'custom', permissions: ['menu'], access: 'view' }],
    });
    assert.equal(m.validateSync(), undefined);
    assert.equal(m.branches[0].access, 'view');
    assert.deepEqual(m.branches[0].permissions, ['menu']);
  });

  test('branch access defaults to full', () => {
    const m = new GroupMember({
      groupId: gid, passwordHash: 'x', email: 'a@b.c',
      branches: [{ restaurantId: new mongoose.Types.ObjectId(), role: 'custom' }],
    });
    assert.equal(m.branches[0].access, 'full');
  });

  test('is active by default', () => {
    const m = new GroupMember({ groupId: gid, passwordHash: 'x', email: 'a@b.c' });
    assert.equal(m.isActive, true);
  });
});
