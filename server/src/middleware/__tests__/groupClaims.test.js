import { test } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { authenticate, requireGroupOwner } from '../auth.middleware.js';

process.env.JWT_SECRET = process.env.JWT_SECRET || 'x'.repeat(40);

function mkReq(payload) {
  const token = jwt.sign(payload, process.env.JWT_SECRET, { algorithm: 'HS256' });
  return { cookies: {}, headers: { authorization: `Bearer ${token}` } };
}
function mkRes() {
  return { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
}

test('authenticate copies actingAs/groupId/access onto req.user', async () => {
  // superadmin-style role skips Session lookup; use a role in the admin skip-list is not group_owner,
  // so instead stub: group tokens are NOT in the admin list and WOULD hit Session. Use role superadmin path?
  // For a pure unit test we bypass Session by using role 'superadmin' is wrong. Instead assert on a
  // group_owner token by mocking Session via env: authenticate requires a Session for non-admin roles.
  // We validate the claim-copy for an admin role that skips Session.
  const req = mkReq({ id: 'g1', role: 'superadmin', groupId: 'g1', actingAs: 'group', access: 'view', chainTier: 'owner' });
  const res = mkRes();
  let called = false;
  await authenticate(req, res, () => { called = true; });
  assert.equal(called, true);
  assert.equal(req.user.actingAs, 'group');
  assert.equal(req.user.groupId, 'g1');
  assert.equal(req.user.access, 'view');
  assert.equal(req.user.chainTier, 'owner');
});

test('requireGroupOwner is an array ending in an authorize guard', () => {
  assert.ok(Array.isArray(requireGroupOwner));
  assert.equal(requireGroupOwner.length, 2);
  assert.equal(typeof requireGroupOwner[1], 'function');
});
