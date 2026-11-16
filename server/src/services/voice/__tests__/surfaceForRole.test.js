import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { surfaceForRole, ROLE_SURFACE } from '../surfaceForRole.js';

// Contract C3 (docs/superpowers/plans/2026-10-08-chotu-diwali-team-plan.md §4).
describe('surfaceForRole (C3 — role is the surface)', () => {
  for (const role of ['owner', 'manager', 'supervisor', 'captain', 'cashier']) {
    it(`${role} -> floor`, () => assert.equal(surfaceForRole(role), 'floor'));
  }

  it('kitchen -> kitchen', () => assert.equal(surfaceForRole('kitchen'), 'kitchen'));

  it('a role outside C3 resolves to null, not a guessed surface', () => {
    assert.equal(surfaceForRole('custom'), null);
    assert.equal(surfaceForRole('accountant'), null);
    assert.equal(surfaceForRole(undefined), null);
  });

  it('a role outside C3 takes the caller fallback when one is given', () => {
    assert.equal(surfaceForRole('custom', { fallback: 'kitchen' }), 'kitchen');
    assert.equal(surfaceForRole(undefined, { fallback: 'floor' }), 'floor');
  });

  it('a C3 role ignores the fallback — the role wins over the endpoint', () => {
    assert.equal(surfaceForRole('kitchen', { fallback: 'floor' }), 'kitchen');
    assert.equal(surfaceForRole('captain', { fallback: 'kitchen' }), 'floor');
  });

  it('does not resolve inherited object keys as roles', () => {
    assert.equal(surfaceForRole('toString'), null);
    assert.equal(surfaceForRole('__proto__'), null);
  });

  it('the map is frozen', () => {
    assert.ok(Object.isFrozen(ROLE_SURFACE));
  });
});
