// HRMS ships dark. `Restaurant.flags.hrms` is the per-outlet switch on top of
// the `hr` plan feature — both must be on. The gate returns 404 rather than
// 403 for the same reason `requireOpsFlag` does: a 403 would tell a caller
// that the outlet exists and simply lacks the feature, and the 404-vs-403
// split then becomes an oracle. See ops.routes.js.
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, Restaurant, requireHrFlag, app, routeHandlerNames;

const mockRes = () => ({
  statusCode: 200, body: null,
  status(c) { this.statusCode = c; return this; },
  json(b) { this.body = b; return this; },
});

before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  Restaurant = (await import('../models/Restaurant.js')).default;
  ({ requireHrFlag } = await import('./hr.routes.js'));
  app = (await import('../app.js')).default;
  ({ routeHandlerNames } = await import('../config/routeCoverage.js'));
});
after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
beforeEach(async () => { await Restaurant.deleteMany({}); });

const makeRestaurant = async (flags) => Restaurant.create({
  name: 'Test Cafe',
  owner: { name: 'O', email: `o${Math.random()}@x.com`, phone: '9', passwordHash: 'x' },
  plan: { tier: 'growth', isActive: true },
  flags,
});

describe('requireHrFlag', () => {
  test('is off by default — a new restaurant does not get HRMS', async () => {
    const r = await makeRestaurant(undefined);
    const res = mockRes();
    let called = false;
    await requireHrFlag({ params: { restaurantId: r._id.toString() } }, res, () => { called = true; });
    assert.equal(called, false);
    assert.equal(res.statusCode, 404, 'a 403 would reveal the outlet exists without the feature');
  });

  test('lets the request through when the flag is on', async () => {
    const r = await makeRestaurant({ hrms: true });
    const res = mockRes();
    let called = false;
    await requireHrFlag({ params: { restaurantId: r._id.toString() } }, res, () => { called = true; });
    assert.equal(called, true);
    assert.equal(res.statusCode, 200);
  });

  test('404s for an outlet that does not exist, same as one without the flag', async () => {
    const res = mockRes();
    let called = false;
    await requireHrFlag(
      { params: { restaurantId: new mongoose.Types.ObjectId().toString() } },
      res,
      () => { called = true; }
    );
    assert.equal(called, false);
    assert.equal(res.statusCode, 404);
  });
});

describe('every HR route carries the flag gate', () => {
  const R = '/api/v1/restaurants/:restaurantId';
  const ROUTES = [
    [`${R}/hr/attendance`, 'GET'],
    [`${R}/hr/attendance/:date`, 'GET'],
    [`${R}/hr/attendance/:date`, 'PATCH'],
    [`${R}/hr/attendance/:date/reopen`, 'POST'],
    [`${R}/hr/people`, 'GET'],
    [`${R}/hr/people/:staffId`, 'PUT'],
    [`${R}/hr/marks`, 'GET'],
    [`${R}/hr/payroll/rules`, 'GET'],
    [`${R}/hr/payroll/rules`, 'PUT'],
    [`${R}/hr/payroll`, 'GET'],
    [`${R}/hr/payroll/:year/:month/compute`, 'POST'],
    [`${R}/hr/payroll/:runId`, 'GET'],
    [`${R}/hr/payroll/:runId`, 'DELETE'],
    [`${R}/hr/payroll/:runId/approve`, 'POST'],
    [`${R}/hr/payroll/:runId/pay`, 'POST'],
    [`${R}/hr/payroll/:runId/payslip/:staffId`, 'GET'],
    [`${R}/hr/payroll/:runId/payout-sheet`, 'GET'],
  ];

  test('no HR route is reachable without the outlet check and the flag gate', () => {
    for (const [path, method] of ROUTES) {
      const chain = routeHandlerNames(app, path, method);
      assert.ok(chain, `${method} ${path} is not mounted`);
      assert.ok(chain.includes('requireHrFlag'), `${method} ${path} is missing requireHrFlag`);
      assert.ok(chain.includes('requireOutletMatch'), `${method} ${path} is missing requireOutletMatch`);
    }
  });

  test('the outlet check runs BEFORE the flag gate, so status codes are not an oracle', () => {
    for (const [path, method] of ROUTES) {
      const chain = routeHandlerNames(app, path, method);
      assert.ok(
        chain.indexOf('requireOutletMatch') < chain.indexOf('requireHrFlag'),
        `${method} ${path}: a cross-tenant caller must be refused before the flag is consulted`
      );
    }
  });
});

// The kiosk gate is a separate chain from the human routes above: its caller
// is a device with no JWT, so it has no `requireOutletMatch` at all — the
// equivalent tenant check is `requireKioskOwnsRestaurant`. Nothing enforced
// its presence or its ordering before this: self-mark was the first route on
// this chain, and hr.routes.js's own docblock calling the order
// "LOAD-BEARING" was, until then, asserted nowhere. The roster read (Task 8)
// shares the exact same `kioskGate` array, so it is pinned here too.
describe('the self-mark kiosk gate carries the same ordering guarantee', () => {
  const R = '/api/v1/restaurants/:restaurantId';
  const KIOSK_ROUTES = [
    [`${R}/hr/self-mark`, 'POST'],
    [`${R}/hr/self-mark/roster`, 'GET'],
    // The consent acceptance (final wave) shares the same kioskGate array.
    [`${R}/hr/self-mark/consent`, 'POST'],
  ];

  // The two WRITE routes. The roster is a read and carries no limiter.
  const KIOSK_WRITE_ROUTES = [
    [`${R}/hr/self-mark`, 'POST'],
    [`${R}/hr/self-mark/consent`, 'POST'],
  ];

  test('every kiosk-chain middleware is present', () => {
    for (const [path, method] of KIOSK_ROUTES) {
      const chain = routeHandlerNames(app, path, method);
      assert.ok(chain, `${method} ${path} is not mounted`);
      assert.ok(chain.includes('requireHrKiosk'), `${method} ${path} is missing requireHrKiosk`);
      assert.ok(chain.includes('requireKioskOwnsRestaurant'), `${method} ${path} is missing requireKioskOwnsRestaurant`);
      assert.ok(chain.includes('requireHrFlag'), `${method} ${path} is missing requireHrFlag`);
    }
  });

  // The per-device limiter must sit AFTER auth. Keyed before it, on whatever
  // the caller sent, an unauthenticated caller varying the header gets a
  // fresh bucket per request and the limiter bounds nothing where it matters
  // most — which is what the single `Authorization`-keyed limiter did. The
  // per-IP one stays in front, because something has to bound a caller with
  // no identity at all.
  test('the per-device limiter is keyed AFTER auth, with a per-IP one in front', () => {
    for (const [path, method] of KIOSK_WRITE_ROUTES) {
      const chain = routeHandlerNames(app, path, method);
      assert.ok(chain, `${method} ${path} is not mounted`);
      const ip = chain.indexOf('kioskIpRateLimit');
      const auth = chain.indexOf('requireHrKiosk');
      const device = chain.indexOf('kioskDeviceRateLimit');
      assert.ok(ip !== -1, `${method} ${path} has no per-IP limiter`);
      assert.ok(device !== -1, `${method} ${path} has no per-device limiter`);
      assert.ok(ip < auth, `${method} ${path}: the per-IP limiter must run before auth`);
      assert.ok(
        device > auth,
        `${method} ${path}: the per-device limiter must run AFTER requireHrKiosk, or req.kiosk.deviceId is undefined and every caller shares one bucket`,
      );
    }
  });

  test('requireKioskOwnsRestaurant runs BEFORE requireHrFlag, so status codes are not an oracle', () => {
    for (const [path, method] of KIOSK_ROUTES) {
      const chain = routeHandlerNames(app, path, method);
      assert.ok(
        chain.indexOf('requireKioskOwnsRestaurant') < chain.indexOf('requireHrFlag'),
        `${method} ${path}: a cross-tenant kiosk caller must be refused before the flag is consulted`
      );
    }
  });
});
