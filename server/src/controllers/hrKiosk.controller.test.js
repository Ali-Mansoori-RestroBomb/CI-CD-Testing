import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, Restaurant, PairingSession, ctrl, rid;

const mockRes = () => ({
  statusCode: 200, body: null,
  status(c) { this.statusCode = c; return this; },
  json(b) { this.body = b; return this; },
});
const next = (err) => { if (err) throw err; };

before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  Restaurant = (await import('../models/Restaurant.js')).default;
  PairingSession = (await import('../models/PairingSession.js')).default;
  await PairingSession.createIndexes();
  ctrl = await import('./hrKiosk.controller.js');
});
after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

beforeEach(async () => {
  await Promise.all([Restaurant.deleteMany({}), PairingSession.deleteMany({})]);
  const r = await Restaurant.create({
    name: 'Test Cafe',
    owner: { name: 'O', email: `o${Date.now()}@x.com`, phone: '9', passwordHash: 'x' },
    plan: { tier: 'growth', isActive: true },
    flags: { hrms: true },
    location: { type: 'Point', coordinates: [77.5946, 12.9716] },
  });
  rid = r._id.toString();
});

const ownerReq = (over = {}) => ({
  params: { restaurantId: rid }, body: {},
  user: { id: rid, role: 'owner', restaurantId: rid }, ...over,
});

const startPair = async () => {
  const res = mockRes();
  await ctrl.startKioskPairing(ownerReq({ body: { deviceLabel: 'Counter tablet' } }), res, next);
  return res;
};

describe('startKioskPairing', () => {
  test('issues a short code for an hr_kiosk session', async () => {
    const res = await startPair();
    assert.equal(res.statusCode, 200);
    assert.match(res.body.shortCode, /^[0-9A-Z]{6}$/);
    assert.ok(res.body.expiresAt);
    const s = await PairingSession.findOne({ shortCode: res.body.shortCode }).lean();
    assert.equal(s.deviceKind, 'hr_kiosk');
  });

  test('refuses when the store has no location on file — the fence would be unenforceable', async () => {
    await Restaurant.updateOne({ _id: rid }, { $unset: { location: 1 } });
    const res = mockRes();
    await ctrl.startKioskPairing(ownerReq(), res, next);
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /location/i);
  });
});

describe('claimKioskPairing', () => {
  const claimReq = (body) => ({ body });

  test('a valid code hands back a token and the outlet id', async () => {
    const start = await startPair();
    const res = mockRes();
    await ctrl.claimKioskPairing(claimReq({ code: start.body.shortCode, deviceId: 'tab-1' }), res, next);
    assert.ok(res.body.token);
    assert.equal(res.body.restaurantId, rid);
    const doc = await Restaurant.findById(rid).lean();
    assert.equal(doc.hrKiosks[0].deviceId, 'tab-1');
    assert.equal(doc.hrKiosks[0].token, res.body.token);
  });

  test('a second device cannot claim the same code', async () => {
    const start = await startPair();
    await ctrl.claimKioskPairing(claimReq({ code: start.body.shortCode, deviceId: 'tab-1' }), mockRes(), next);
    const res = mockRes();
    await ctrl.claimKioskPairing(claimReq({ code: start.body.shortCode, deviceId: 'tab-2' }), res, next);
    assert.equal(res.statusCode, 400);
  });

  test('a retry from the SAME device is idempotent', async () => {
    const start = await startPair();
    const first = mockRes();
    await ctrl.claimKioskPairing(claimReq({ code: start.body.shortCode, deviceId: 'tab-1' }), first, next);
    const again = mockRes();
    await ctrl.claimKioskPairing(claimReq({ code: start.body.shortCode, deviceId: 'tab-1' }), again, next);
    assert.equal(again.body.token, first.body.token);
    const doc = await Restaurant.findById(rid).lean();
    assert.equal(doc.hrKiosks.length, 1, 'a retry must not pair a second row');
  });

  test('requires code and deviceId', async () => {
    // A real, live code — not an arbitrary string against an empty
    // collection. A previous version of this test posted { code: 'ABC123' }
    // with beforeEach having just cleared PairingSession, so it passed even
    // with the presence check deleted: String(undefined).trim() is the
    // string 'undefined', which PASSES DEVICE_ID_RE, so the claim would
    // proceed, miss on the fake code, and return 400 from the wrong branch.
    // Claiming a REAL code with deviceId omitted is the only way this test
    // fails for exactly the presence check being gone.
    const start = await startPair();
    const res = mockRes();
    await ctrl.claimKioskPairing(claimReq({ code: start.body.shortCode }), res, next);
    assert.equal(res.statusCode, 400);
    const doc = await Restaurant.findById(rid).lean();
    assert.equal((doc.hrKiosks ?? []).length, 0, 'a missing deviceId must not pair a kiosk');
  });

  test('an expired code is refused', async () => {
    const start = await startPair();
    await PairingSession.updateOne({ shortCode: start.body.shortCode }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    const res = mockRes();
    await ctrl.claimKioskPairing(claimReq({ code: start.body.shortCode, deviceId: 'tab-1' }), res, next);
    assert.equal(res.statusCode, 400);
  });

  // --- Extra requirement A -------------------------------------------------
  // A unique multikey index on hrKiosks.token only rejects a collision ACROSS
  // documents — Mongo dedupes index keys within one document's array, so two
  // rows in the SAME restaurant's hrKiosks[] can carry the same token today.
  // claimKioskPairing must refuse to push a token that is already present on
  // the document it is about to $push into.
  test('never ends up with two hrKiosks rows sharing one token, even if two sessions mint the same token', async () => {
    const sharedToken = 'duplicate-token-fixture';
    const future = new Date(Date.now() + 5 * 60 * 1000);
    await PairingSession.create({
      restaurantId: rid, shortCode: 'AAA111', agentToken: sharedToken,
      deviceKind: 'hr_kiosk', status: 'pending', expiresAt: future,
    });
    await PairingSession.create({
      restaurantId: rid, shortCode: 'BBB222', agentToken: sharedToken,
      deviceKind: 'hr_kiosk', status: 'pending', expiresAt: future,
    });
    await ctrl.claimKioskPairing(claimReq({ code: 'AAA111', deviceId: 'tab-1' }), mockRes(), next);
    // The second claim must not add a second hrKiosks row carrying the same
    // token, no matter how its own response is shaped.
    await ctrl.claimKioskPairing(claimReq({ code: 'BBB222', deviceId: 'tab-2' }), mockRes(), next);
    const doc = await Restaurant.findById(rid).lean();
    const rows = (doc.hrKiosks ?? []).filter((k) => k.token === sharedToken);
    assert.equal(rows.length, 1, 'the same token must never appear twice in one restaurant\'s hrKiosks[]');
  });

  // --- Extra requirement B -------------------------------------------------
  // deviceId flows unvalidated into `'kiosk:' + deviceId` as an audit actorId
  // typed ObjectId elsewhere; an oversized or odd-charset id throws inside a
  // swallowed try/catch there and silently drops the audit row. Reject at
  // issuance instead.
  test('rejects a deviceId longer than 64 characters', async () => {
    const start = await startPair();
    const res = mockRes();
    await ctrl.claimKioskPairing(
      claimReq({ code: start.body.shortCode, deviceId: 'x'.repeat(65) }),
      res, next,
    );
    assert.equal(res.statusCode, 400);
    const doc = await Restaurant.findById(rid).lean();
    assert.equal((doc.hrKiosks ?? []).length, 0, 'an invalid deviceId must not be paired');
  });

  test('rejects a deviceId containing a disallowed character', async () => {
    const start = await startPair();
    const res = mockRes();
    await ctrl.claimKioskPairing(
      claimReq({ code: start.body.shortCode, deviceId: 'tab/1' }),
      res, next,
    );
    assert.equal(res.statusCode, 400);
    const doc = await Restaurant.findById(rid).lean();
    assert.equal((doc.hrKiosks ?? []).length, 0, 'an invalid deviceId must not be paired');
  });

  // A dot segment PASSES the charset regex, and a kiosk paired under one
  // cannot be revoked through a path segment: `DELETE .../hr/kiosks/..` has
  // its dot segment stripped by URL normalisation before the request leaves,
  // lands on `/hr/` (404), and `$pull` matches deviceId and nothing else.
  // Revocation is the only control the spec has over a stolen tablet.
  // (The query form below reaches such a row; this guard is what stops one
  // ever being created again, whatever URL shape a future caller picks.)
  //
  // Table-driven so `.` and `..` are BOTH covered: normalisation removes
  // `.` segments and resolves `..` upward, so a fix for one is not a fix for
  // the other.
  for (const bad of ['.', '..']) {
    test(`rejects the dot-segment deviceId "${bad}" — it would be unrevokable`, async () => {
      const start = await startPair();
      const res = mockRes();
      await ctrl.claimKioskPairing(
        claimReq({ code: start.body.shortCode, deviceId: bad }),
        res, next,
      );
      assert.equal(res.statusCode, 400);
      const doc = await Restaurant.findById(rid).lean();
      assert.equal((doc.hrKiosks ?? []).length, 0, 'a dot-segment deviceId must never be paired');
    });
  }

  // The guard must be NARROW: `...` and a leading dot are ordinary names that
  // URL normalisation leaves alone, and refusing them would be a charset
  // change dressed up as a security fix.
  test('still accepts ordinary ids that merely contain dots', async () => {
    const start = await startPair();
    const res = mockRes();
    await ctrl.claimKioskPairing(
      claimReq({ code: start.body.shortCode, deviceId: 'tab.1...x' }),
      res, next,
    );
    assert.ok(res.body.token, 'a dotted-but-not-dot-segment id is a valid device id');
  });
});

describe('listKiosks and revokeKiosk', () => {
  test('lists paired kiosks without leaking their tokens', async () => {
    const start = await startPair();
    await ctrl.claimKioskPairing({ body: { code: start.body.shortCode, deviceId: 'tab-1' } }, mockRes(), next);
    const res = mockRes();
    await ctrl.listKiosks(ownerReq(), res, next);
    assert.equal(res.body.kiosks.length, 1);
    assert.equal(res.body.kiosks[0].deviceId, 'tab-1');
    assert.equal(res.body.kiosks[0].token, undefined, 'a token must never reach the dashboard');
  });

  test('revoking pulls the row', async () => {
    const start = await startPair();
    await ctrl.claimKioskPairing({ body: { code: start.body.shortCode, deviceId: 'tab-1' } }, mockRes(), next);
    const res = mockRes();
    await ctrl.revokeKiosk(ownerReq({ params: { restaurantId: rid, deviceId: 'tab-1' } }), res, next);
    assert.equal(res.body.ok, true);
    const doc = await Restaurant.findById(rid).lean();
    assert.equal((doc.hrKiosks ?? []).length, 0);
  });

  test('revoking an unknown device is a 404, not a silent success', async () => {
    const res = mockRes();
    await ctrl.revokeKiosk(ownerReq({ params: { restaurantId: rid, deviceId: 'ghost' } }), res, next);
    assert.equal(res.statusCode, 404);
  });

  // The caller sends `deviceId` as a QUERY parameter, not a path segment, so
  // that an id a path cannot carry is still revokable from the dashboard (see
  // DOT_SEGMENT_RE's docblock and client/src/api/hr.js). Both dot segments,
  // because normalisation drops `.` and resolves `..` — the two shapes fail
  // differently in a path, and this route has to carry both.
  for (const bad of ['.', '..']) {
    test(`revokes the dot-segment deviceId "${bad}" via the query form`, async () => {
      // Seeded directly: claimKioskPairing refuses this id now, so the only
      // way such a row exists is from before that guard — which is precisely
      // the row this form is here to reach.
      await Restaurant.updateOne(
        { _id: rid },
        { $push: { hrKiosks: { token: `t-${bad.length}`, deviceId: bad, createdAt: new Date() } } },
      );
      const res = mockRes();
      await ctrl.revokeKiosk(
        ownerReq({ params: { restaurantId: rid }, query: { deviceId: bad } }), res, next,
      );
      assert.equal(res.body.ok, true);
      const doc = await Restaurant.findById(rid).lean();
      assert.equal((doc.hrKiosks ?? []).length, 0, 'the query form must actually pull the row');
    });
  }

  // `?deviceId=a&deviceId=b` parses to an ARRAY, and a missing one to
  // `undefined`. `String()`-ing either would send 'a,b' or the literal
  // 'undefined' into the $pull filter — a value the caller never sent.
  for (const [label, query] of [
    ['missing', {}],
    ['repeated (an array)', { deviceId: ['tab-1', 'tab-2'] }],
    ['empty', { deviceId: '' }],
  ]) {
    test(`a ${label} query deviceId is a 400, and pulls nothing`, async () => {
      const start = await startPair();
      await ctrl.claimKioskPairing({ body: { code: start.body.shortCode, deviceId: 'tab-1' } }, mockRes(), next);
      const res = mockRes();
      await ctrl.revokeKiosk(ownerReq({ params: { restaurantId: rid }, query }), res, next);
      assert.equal(res.statusCode, 400);
      const doc = await Restaurant.findById(rid).lean();
      assert.equal(doc.hrKiosks.length, 1, 'a request with no usable deviceId must remove nothing');
    });
  }

  // The realistic case for the bug this filter fixes: `{ timestamps: true }`
  // bumps `updatedAt` (and so `modifiedCount`) on ANY matching updateOne, paired
  // kiosks or not — so a restaurant with an existing, unrelated kiosk row is the
  // case that actually exercises whether $pull matching nothing is distinguished
  // from the document merely matching the query.
  test('revoking an unknown device is still a 404 when the restaurant has OTHER paired kiosks', async () => {
    const start = await startPair();
    await ctrl.claimKioskPairing({ body: { code: start.body.shortCode, deviceId: 'tab-1' } }, mockRes(), next);
    const res = mockRes();
    await ctrl.revokeKiosk(ownerReq({ params: { restaurantId: rid, deviceId: 'ghost' } }), res, next);
    assert.equal(res.statusCode, 404);
    const doc = await Restaurant.findById(rid).lean();
    assert.equal(doc.hrKiosks.length, 1, 'the real kiosk must remain untouched by a ghost revoke');
  });
});
