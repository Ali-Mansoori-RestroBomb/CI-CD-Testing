import { test } from 'node:test';
import assert from 'node:assert/strict';
import { enforceViewOnly } from '../viewOnly.middleware.js';

function res() {
  return { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
}

test('blocks POST on view-only session', () => {
  const r = res(); let nexted = false;
  enforceViewOnly({ method: 'POST', path: '/api/v1/restaurants/orders', user: { access: 'view' } }, r, () => { nexted = true; });
  assert.equal(nexted, false);
  assert.equal(r.code, 403);
  assert.match(r.body.error, /view-only/i);
});

test('allows GET on view-only session', () => {
  const r = res(); let nexted = false;
  enforceViewOnly({ method: 'GET', user: { access: 'view' } }, r, () => { nexted = true; });
  assert.equal(nexted, true);
});

test('allows POST for full-access session', () => {
  const r = res(); let nexted = false;
  enforceViewOnly({ method: 'POST', path: '/api/v1/restaurants/orders', user: { access: 'full' } }, r, () => { nexted = true; });
  assert.equal(nexted, true);
});

test('no-op when no user (public/unauthed)', () => {
  const r = res(); let nexted = false;
  enforceViewOnly({ method: 'POST', user: undefined }, r, () => { nexted = true; });
  assert.equal(nexted, true);
});

test('allows POST to /group/resume even for a view-only session', () => {
  const r = res(); let nexted = false;
  enforceViewOnly({ method: 'POST', path: '/api/v1/group/resume', user: { access: 'view' } }, r, () => { nexted = true; });
  assert.equal(nexted, true);
});

test('allows POST to logout even for a view-only session', () => {
  const r = res(); let nexted = false;
  enforceViewOnly({ method: 'POST', path: '/api/v1/restaurants/sessions/logout', user: { access: 'view' } }, r, () => { nexted = true; });
  assert.equal(nexted, true);
});
