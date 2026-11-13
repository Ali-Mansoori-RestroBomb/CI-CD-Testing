import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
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
  let app, supertest, mongoServer;
  before(async () => {
    // authenticate() re-reads Admin.isActive for admin tokens, so the token's admin must exist.
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    await (await import('../models/Admin.js')).default.create({ _id: '000000000000000000000001', username: 'fixture', email: 'fixture@rb.com', displayName: 'Fixture', passwordHash: 'h', role: 'support' });
    ({ default: supertest } = await import('supertest'));
    const { requirePermission } = await import('./auth.middleware.js');
    app = express();
    app.get('/payments', ...requirePermission('payments'), (req, res) => res.json({ ok: true }));
    app.get('/finder', ...requirePermission('finder_analytics'), (req, res) => res.json({ ok: true }));
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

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

  // Task 7 (round 2): every remaining requireSuperadmin holdout in the panel moves to
  // requirePermission, and the aggregator file's path-less router.use is broken up into
  // per-route guards (it was silently fronting the whole /api/v1/superadmin prefix — see
  // Finding 2 of the round-1 review). requirePermission returns an array
  // ([authenticate, gate]), so call sites spread it — the call shape, not just the name,
  // differs from the pre-Task-7 bare `requireSuperadmin` identifier.
  //
  // guardCall/guardName/escapeForRegex build the expected call-shape string and its bare
  // imported identifier from a single permission key, so each distinct guard used below is
  // still declared in exactly one place (its permission key) — never hand-duplicated into
  // a regex literal.
  function guardCall(permission) {
    return `...requirePermission('${permission}')`;
  }
  function guardName(call) {
    return call.replace(/^\.\.\./, '').replace(/\(.*$/, '');
  }
  function escapeForRegex(str) {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  const PLATFORM_HEALTH_GUARD = guardCall('platform_health');
  const PLATFORM_HEALTH_PATTERN = escapeForRegex(PLATFORM_HEALTH_GUARD);
  const PLATFORM_HEALTH_IMPORT_NAME = guardName(PLATFORM_HEALTH_GUARD);

  const BUSINESS_METRICS_GUARD = guardCall('business_metrics');
  const BUSINESS_METRICS_PATTERN = escapeForRegex(BUSINESS_METRICS_GUARD);
  const BUSINESS_METRICS_IMPORT_NAME = guardName(BUSINESS_METRICS_GUARD);

  test("all 5 whatsapp routes carry ...requirePermission('platform_health') on their line", () => {
    const filePath = join(__dirname, '../routes/superadmin.whatsapp.routes.js');
    const source = readFileSync(filePath, 'utf8');

    // Assert file imports the guard (derived from PLATFORM_HEALTH_GUARD)
    assert.match(source, new RegExp(`import.*${PLATFORM_HEALTH_IMPORT_NAME}`), `file must import ${PLATFORM_HEALTH_IMPORT_NAME}`);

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
        new RegExp(`router\\.${route.method}\\s*\\([^)]*${route.path}[^)]*${PLATFORM_HEALTH_PATTERN}`),
        `Line ${route.lineNum}: must have router.${route.method}('${route.path}', ${PLATFORM_HEALTH_GUARD}, ...)`
      );
    }
  });

  test("all 4 aggregator routes carry ...requirePermission('platform_health') on their own line — no path-less router.use", () => {
    const filePath = join(__dirname, '../routes/superadmin.aggregator.routes.js');
    const source = readFileSync(filePath, 'utf8');

    // Assert file imports the guard (derived from PLATFORM_HEALTH_GUARD)
    assert.match(source, new RegExp(`import.*${PLATFORM_HEALTH_IMPORT_NAME}`), `file must import ${PLATFORM_HEALTH_IMPORT_NAME}`);

    // A path-less router.use(...) here would front every request that falls through to this
    // router regardless of path — including, at this file's actual mount point, the entire
    // /api/v1/superadmin prefix shared with sibling routers (app.js mounts three routers on
    // the same prefix). That silently imposes platform_health on whatever the next route
    // happens to be. Each route must carry its own guard instead.
    assert.doesNotMatch(source, /router\.use\s*\(/, 'must not guard via a path-less router.use(...)');

    // Assert all 4 known routes carry the guard on their own definition line.
    // File format: router.METHOD('/path', ...requirePermission('platform_health'), controller);
    const routePatterns = [
      { method: 'post', path: '/restaurants/:rid/aggregator/token', lineNum: 7 },
      { method: 'post', path: '/restaurants/:rid/aggregator/feature', lineNum: 8 },
      { method: 'get', path: '/aggregator/health', lineNum: 9 },
      { method: 'post', path: '/restaurants/:rid/aggregator/dyno/token/rotate', lineNum: 10 },
    ];

    const lines = source.split('\n');
    for (const route of routePatterns) {
      const lineIdx = route.lineNum - 1; // convert to 0-based
      const routeLine = lines[lineIdx];
      assert.match(
        routeLine,
        new RegExp(`router\\.${route.method}\\s*\\([^)]*${route.path.replace(/[/:]/g, (m) => '\\' + m)}[^)]*${PLATFORM_HEALTH_PATTERN}`),
        `Line ${route.lineNum}: must have router.${route.method}('${route.path}', ${PLATFORM_HEALTH_GUARD}, ...)`
      );
    }
  });

  test("connect funnel route carries ...requirePermission('business_metrics') on its line, not requireSuperadmin", () => {
    // N8's last holdout (round-1 review Finding 1): this route was the only remaining
    // requireSuperadmin site in the panel, which made it permanently undelegatable since
    // authorize('superadmin', 'root') can only ever match root.
    const filePath = join(__dirname, '../routes/connectFunnel.routes.js');
    const source = readFileSync(filePath, 'utf8');

    assert.doesNotMatch(source, /\brequireSuperadmin\b/, 'must not reference requireSuperadmin anywhere in the file');
    assert.match(source, new RegExp(`import.*${BUSINESS_METRICS_IMPORT_NAME}`), `file must import ${BUSINESS_METRICS_IMPORT_NAME}`);

    const lineNum = 13;
    const lines = source.split('\n');
    const routeLine = lines[lineNum - 1];
    assert.match(
      routeLine,
      new RegExp(`router\\.get\\s*\\([^)]*/funnel[^)]*${BUSINESS_METRICS_PATTERN}`),
      `Line ${lineNum}: must have router.get('/funnel', ${BUSINESS_METRICS_GUARD}, ...)`
    );
  });
});
