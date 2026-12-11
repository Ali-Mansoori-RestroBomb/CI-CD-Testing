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

// The chain console used to be exempt from view-only enforcement WHOLESALE,
// on the reasoning that nothing under /group/ was a branch write. That stopped
// being true once the console gained writes of its own: approving expenses and
// publishing offers across every branch are the widest powers in the product,
// and they were reachable from the most restricted session type there is.

test('a view-only session cannot approve a chain expense', () => {
  const r = res(); let nexted = false;
  enforceViewOnly(
    { method: 'POST', path: '/api/v1/group/finance/approvals/64ab/64cd', user: { access: 'view' } },
    r, () => { nexted = true; }
  );
  assert.equal(nexted, false);
  assert.equal(r.code, 403);
});

test('a view-only session cannot publish or toggle chain offers', () => {
  for (const [method, path] of [['POST', '/api/v1/group/offers'], ['PATCH', '/api/v1/group/offers/toggle']]) {
    const r = res(); let nexted = false;
    enforceViewOnly({ method, path, user: { access: 'view' } }, r, () => { nexted = true; });
    assert.equal(nexted, false, `${method} ${path} should be refused`);
    assert.equal(r.code, 403);
  }
});

test('a view-only session can still READ the chain console', () => {
  const r = res(); let nexted = false;
  enforceViewOnly({ method: 'GET', path: '/api/v1/group/finance/pnl', user: { access: 'view' } }, r, () => { nexted = true; });
  assert.equal(nexted, true);
});

test('a view-only session can still enter a branch and come back', () => {
  // Navigation, not a change to anything — blocking it would strand them.
  for (const path of ['/api/v1/group/branches/64ab/enter', '/api/v1/group/resume']) {
    const r = res(); let nexted = false;
    enforceViewOnly({ method: 'POST', path, user: { access: 'view' } }, r, () => { nexted = true; });
    assert.equal(nexted, true, `${path} must stay reachable`);
  }
});

test('a FULL-access group session is unaffected by all of the above', () => {
  const r = res(); let nexted = false;
  enforceViewOnly({ method: 'POST', path: '/api/v1/group/offers', user: { access: 'full' } }, r, () => { nexted = true; });
  assert.equal(nexted, true);
});
