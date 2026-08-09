import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import jwt from 'jsonwebtoken';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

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

describe('Task 7 surface coupling (static file assertions coupled to real route source)', () => {
  const __filename = fileURLToPath(import.meta.url);
  const __dirname = dirname(__filename);
  // Task 7 flips this single constant; all assertions below derive from it. Change nothing else.
  // Pre-Task-7 this was the bare identifier 'requireSuperadmin'. requirePermission returns an
  // array ([authenticate, gate]), so call sites spread it — the call shape, not just the name,
  // changed. currentGuardName is derived from currentGuard rather than hand-duplicated, so the
  // guard is still declared in exactly one place.
  const currentGuard = "...requirePermission('platform_health')";
  const currentGuardName = currentGuard.replace(/^\.\.\./, '').replace(/\(.*$/, '');

  function escapeForRegex(str) {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }
  const currentGuardPattern = escapeForRegex(currentGuard);

  test("all 5 whatsapp routes carry ...requirePermission('platform_health') on their line", () => {
    const filePath = join(__dirname, '../routes/superadmin.whatsapp.routes.js');
    const source = readFileSync(filePath, 'utf8');

    // Assert file imports the guard (derived from the currentGuard constant)
    assert.match(source, new RegExp(`import.*${currentGuardName}`), `file must import ${currentGuardName}`);

    // Assert all 5 known routes carry the guard on their definition line.
    // File format: router.METHOD('/path', ...requirePermission('platform_health'), controller);
    const routePatterns = [
      { method: 'post', path: '/whatsapp/platform/link', lineNum: 8 },
      { method: 'get', path: '/whatsapp/platform/qr', lineNum: 9 },
      { method: 'get', path: '/whatsapp/platform/status', lineNum: 10 },
      { method: 'delete', path: '/whatsapp/platform/link', lineNum: 11 },
      { method: 'get', path: '/whatsapp/stats', lineNum: 12 },
    ];

    const lines = source.split('\n');
    for (const route of routePatterns) {
      const lineIdx = route.lineNum - 1; // convert to 0-based
      const routeLine = lines[lineIdx];
      assert.match(
        routeLine,
        new RegExp(`router\\.${route.method}\\s*\\([^)]*${route.path}[^)]*${currentGuardPattern}`),
        `Line ${route.lineNum}: must have router.${route.method}('${route.path}', ${currentGuard}, ...)`
      );
    }
  });

  test("aggregator routes are guarded by router.use(...requirePermission('platform_health')), all 4 routes present", () => {
    const filePath = join(__dirname, '../routes/superadmin.aggregator.routes.js');
    const source = readFileSync(filePath, 'utf8');

    // Assert file imports the guard (derived from the currentGuard constant)
    assert.match(source, new RegExp(`import.*${currentGuardName}`), `file must import ${currentGuardName}`);

    // Assert router.use(currentGuard) is present on line 7 (guards all subsequent routes)
    const lines = source.split('\n');
    const line7 = lines[6]; // 0-indexed
    assert.match(
      line7,
      new RegExp(`router\\.use\\(${currentGuardPattern}\\)`),
      `Line 7: must have router.use(${currentGuard}) to guard all routes`
    );

    // Assert all 4 known routes exist (they rely on router.use for the guard)
    const routePatterns = [
      { method: 'post', path: '/restaurants/:rid/aggregator/token' },
      { method: 'post', path: '/restaurants/:rid/aggregator/feature' },
      { method: 'get', path: '/aggregator/health' },
      { method: 'post', path: '/restaurants/:rid/aggregator/dyno/token/rotate' },
    ];

    for (const route of routePatterns) {
      assert.match(
        source,
        new RegExp(`router\\.${route.method}\\s*\\('${route.path.replace(/[\/\:]/g, m => '\\' + m)}'`),
        `must have router.${route.method}('${route.path}', ...)`
      );
    }
  });
});
