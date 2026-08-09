import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import jwt from 'jsonwebtoken';

process.env.JWT_SECRET = process.env.JWT_SECRET || 'x'.repeat(40);

const ROLE_PRESETS = {
  support: ['dashboard', 'restaurants', 'complaints', 'alerts', 'support_queue'],
  sales: ['dashboard', 'leads', 'restaurants'],
};

function tokenFor(role, permissions) {
  return jwt.sign({ id: '000000000000000000000001', role, permissions }, process.env.JWT_SECRET);
}

describe('permission matrix', () => {
  let app, supertest;
  before(async () => {
    ({ default: supertest } = await import('supertest'));
    const { requirePermission } = await import('./auth.middleware.js');
    app = express();
    app.get('/payments', ...requirePermission('payments'), (req, res) => res.json({ ok: true }));
    app.get('/finder', ...requirePermission('finder_analytics'), (req, res) => res.json({ ok: true }));
  });

  test('root bypasses every permission check', async () => {
    const t = tokenFor('root', []);
    await supertest(app).get('/payments').set('Authorization', `Bearer ${t}`).expect(200);
    await supertest(app).get('/finder').set('Authorization', `Bearer ${t}`).expect(200);
  });

  test('support cannot reach payments', async () => {
    const t = tokenFor('support', ROLE_PRESETS.support);
    await supertest(app).get('/payments').set('Authorization', `Bearer ${t}`).expect(403);
  });

  test('sales cannot reach payments', async () => {
    const t = tokenFor('sales', ROLE_PRESETS.sales);
    await supertest(app).get('/payments').set('Authorization', `Bearer ${t}`).expect(403);
  });

  test('a granted permission opens the route', async () => {
    const t = tokenFor('support', [...ROLE_PRESETS.support, 'payments']);
    await supertest(app).get('/payments').set('Authorization', `Bearer ${t}`).expect(200);
  });

  test('finder_analytics is now grantable end to end', async () => {
    const t = tokenFor('support', [...ROLE_PRESETS.support, 'finder_analytics']);
    await supertest(app).get('/finder').set('Authorization', `Bearer ${t}`).expect(200);
  });

  test('the permission gate refuses a non-admin role', async () => {
    // A non-admin token (e.g. 'owner') never reaches requirePermission's role gate in
    // production — the authenticate middleware rejects it at Session lookup. So the role-check
    // branch is unreachable through the full stack and must be tested directly.
    const { requirePermission } = await import('./auth.middleware.js');
    const [, gate] = requirePermission('payments');
    const req = { user: { role: 'owner', permissions: ['payments'] } };
    let status = null;
    const res = {
      status(s) { status = s; return this; },
      json() { return this; },
    };
    let nextCalled = false;
    gate(req, res, () => { nextCalled = true; });
    assert.equal(status, 403);
    assert.equal(nextCalled, false, 'a non-admin role must not pass the gate');
  });
});
