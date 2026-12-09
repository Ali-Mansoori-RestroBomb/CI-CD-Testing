import { test } from 'node:test';
import assert from 'node:assert/strict';
import { requireGroupContext } from '../auth.middleware.js';

function res() {
  return { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
}

test('passes for pure group_owner session', () => {
  const r = res(); let nexted = false;
  requireGroupContext({ user: { role: 'group_owner', groupId: 'g1' } }, r, () => { nexted = true; });
  assert.equal(nexted, true);
});

test('passes for owner token acting as group inside a branch', () => {
  const r = res(); let nexted = false;
  requireGroupContext({ user: { role: 'owner', actingAs: 'group', groupId: 'g1' } }, r, () => { nexted = true; });
  assert.equal(nexted, true);
});

test('403 for a normal owner with no groupId', () => {
  const r = res(); let nexted = false;
  requireGroupContext({ user: { role: 'owner', restaurantId: 'r1' } }, r, () => { nexted = true; });
  assert.equal(nexted, false);
  assert.equal(r.code, 403);
  assert.match(r.body.error, /forbidden/i);
});

test('403 when no user', () => {
  const r = res(); let nexted = false;
  requireGroupContext({ user: undefined }, r, () => { nexted = true; });
  assert.equal(nexted, false);
  assert.equal(r.code, 403);
});
