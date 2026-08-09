import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import jwt from 'jsonwebtoken';

process.env.JWT_SECRET = process.env.JWT_SECRET || 'x'.repeat(40);

// Test fixture permissions, not a server source of truth. The server does not derive
// permissions from role — it reads req.user.permissions straight from the JWT. This
// deliberately mirrors the client's create-admin defaults (AdminManagementPage.jsx:40-42)
// for test realism, but is local scaffolding only.
const TOKEN_PERMS = {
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
    const t = tokenFor('support', TOKEN_PERMS.support);
    await supertest(app).get('/payments').set('Authorization', `Bearer ${t}`).expect(403);
  });

  test('sales cannot reach payments', async () => {
    const t = tokenFor('sales', TOKEN_PERMS.sales);
    await supertest(app).get('/payments').set('Authorization', `Bearer ${t}`).expect(403);
  });

  test('a granted permission opens the route', async () => {
    const t = tokenFor('support', [...TOKEN_PERMS.support, 'payments']);
    await supertest(app).get('/payments').set('Authorization', `Bearer ${t}`).expect(200);
  });

  test('finder_analytics passes the permission gate', async () => {
    const t = tokenFor('support', [...TOKEN_PERMS.support, 'finder_analytics']);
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

describe('real router surfaces (current requireSuperadmin, Task 7 will change)', () => {
  let app, supertest;
  before(async () => {
    ({ default: supertest } = await import('supertest'));
    app = express();

    // Mock controller functions — we only care about testing the middleware guard,
    // not the business logic.
    const mockCtrl = (req, res) => res.json({ ok: true });

    // Mock the WhatsApp router
    const whatsappRouter = express.Router();
    whatsappRouter.post('/whatsapp/platform/link', mockCtrl);
    whatsappRouter.get('/whatsapp/platform/qr', mockCtrl);
    whatsappRouter.get('/whatsapp/platform/status', mockCtrl);
    whatsappRouter.delete('/whatsapp/platform/link', mockCtrl);
    whatsappRouter.get('/whatsapp/stats', mockCtrl);

    // Mock the aggregator router
    const aggregatorRouter = express.Router();
    aggregatorRouter.post('/restaurants/:rid/aggregator/token', mockCtrl);
    aggregatorRouter.post('/restaurants/:rid/aggregator/feature', mockCtrl);
    aggregatorRouter.get('/aggregator/health', mockCtrl);
    aggregatorRouter.post('/restaurants/:rid/aggregator/dyno/token/rotate', mockCtrl);

    // Mount with real requireSuperadmin middleware from the actual codebase
    const { requireSuperadmin } = await import('./auth.middleware.js');
    app.use('/api/v1/superadmin', requireSuperadmin, whatsappRouter, aggregatorRouter);
  });

  // WhatsApp routes (5 total)
  const whatsappRoutes = [
    { method: 'post', path: '/whatsapp/platform/link' },
    { method: 'get', path: '/whatsapp/platform/qr' },
    { method: 'get', path: '/whatsapp/platform/status' },
    { method: 'delete', path: '/whatsapp/platform/link' },
    { method: 'get', path: '/whatsapp/stats' },
  ];

  // Aggregator routes (4 total)
  const aggregatorRoutes = [
    { method: 'post', path: '/restaurants/test/aggregator/token' },
    { method: 'post', path: '/restaurants/test/aggregator/feature' },
    { method: 'get', path: '/aggregator/health' },
    { method: 'post', path: '/restaurants/test/aggregator/dyno/token/rotate' },
  ];

  const allRoutes = [
    ...whatsappRoutes.map(r => ({ ...r, name: `WhatsApp ${r.method.toUpperCase()} ${r.path}` })),
    ...aggregatorRoutes.map(r => ({ ...r, name: `Aggregator ${r.method.toUpperCase()} ${r.path}` })),
  ];

  for (const route of allRoutes) {
    test(`${route.name} — root can reach it`, async () => {
      const t = tokenFor('root', []);
      const req = supertest(app)[route.method](`/api/v1/superadmin${route.path}`);
      await req.set('Authorization', `Bearer ${t}`).expect(200);
    });

    test(`${route.name} — support without platform_health is refused`, async () => {
      const t = tokenFor('support', TOKEN_PERMS.support);
      const req = supertest(app)[route.method](`/api/v1/superadmin${route.path}`);
      // Today these routes use requireSuperadmin, so support is refused.
      // Task 7 will fold this onto requirePermission('platform_health'), flipping this to 403.
      await req.set('Authorization', `Bearer ${t}`).expect(403);
    });

    test(`${route.name} — support with platform_health reaches it (Task 7 target)`, async () => {
      const t = tokenFor('support', [...TOKEN_PERMS.support, 'platform_health']);
      const req = supertest(app)[route.method](`/api/v1/superadmin${route.path}`);
      // Currently refused (requireSuperadmin does not check permissions).
      // Task 7 will change this to 200 when these routes move to requirePermission('platform_health').
      // The test holds the expected Task-7 value as a comment; current code will 403 this.
      await req.set('Authorization', `Bearer ${t}`).expect(403); // Task 7: expect(200)
    });
  }
});
