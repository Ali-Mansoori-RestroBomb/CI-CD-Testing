/**
 * Notification controller — unit tests (mocked Mongoose, no I/O).
 *
 * Calls exported handlers directly with a fake req/res. Mocks Notification
 * model methods so no DB connection is needed.
 */
import { describe, it, mock, before } from 'node:test';
import assert from 'node:assert/strict';
import Notification from '../models/Notification.js';
import Restaurant from '../models/Restaurant.js';

const RID = '507f1f77bcf86cd799439011';
const NID = '507f1f77bcf86cd799439022';

function mockRes() {
  return {
    statusCode: 200,
    body: null,
    status(c) { this.statusCode = c; return this; },
    json(d) { this.body = d; return this; },
  };
}

function fakeIo() {
  return { to: () => ({ emit: () => {} }) };
}

function mockReq({ params = {}, query = {}, role = 'owner' } = {}) {
  return {
    params: { restaurantId: RID, ...params },
    query,
    user: { id: 'u1', role, restaurantId: RID },
    app: { get: () => fakeIo() },
  };
}

describe('notification.controller', () => {
  let ctrl;
  before(async () => { ctrl = await import('./notification.controller.js'); });

  it('GET / returns { notifications: [...] }', async () => {
    const docs = [
      { _id: NID, type: 'pwa_order', status: 'unread', title: 'New order' },
    ];
    const spy = mock.method(Notification, 'find', () => ({
      sort: () => ({ limit: () => ({ lean: async () => docs }) }),
    }));
    try {
      const res = mockRes();
      await ctrl.list(mockReq(), res, (e) => { throw e; });
      assert.equal(res.statusCode, 200);
      assert.ok(Array.isArray(res.body.notifications), 'body.notifications must be an array');
      assert.equal(res.body.notifications.length, 1);
      assert.equal(res.body.notifications[0].type, 'pwa_order');
    } finally { spy.mock.restore(); }
  });

  it('GET / with ?status=unread filters correctly (passes status to service)', async () => {
    let capturedQuery = null;
    const spy = mock.method(Notification, 'find', (q) => {
      capturedQuery = q;
      return { sort: () => ({ limit: () => ({ lean: async () => [] }) }) };
    });
    try {
      const res = mockRes();
      await ctrl.list(mockReq({ query: { status: 'unread' } }), res, (e) => { throw e; });
      assert.equal(res.statusCode, 200);
      assert.equal(capturedQuery.status, 'unread');
    } finally { spy.mock.restore(); }
  });

  it('PATCH /:id/read flips status to read and returns { ok: true }', async () => {
    const updatedDoc = { _id: NID, restaurantId: RID, status: 'read' };
    const spy = mock.method(Notification, 'findOneAndUpdate', async () => updatedDoc);
    try {
      const res = mockRes();
      await ctrl.read(mockReq({ params: { restaurantId: RID, id: NID } }), res, (e) => { throw e; });
      assert.equal(res.statusCode, 200);
      assert.equal(res.body.ok, true);
    } finally { spy.mock.restore(); }
  });

  it('PATCH /:id/read — scopes findOneAndUpdate filter to restaurantId (tenant safety)', async () => {
    let capturedFilter = null;
    const spy = mock.method(Notification, 'findOneAndUpdate', async (filter) => {
      capturedFilter = filter;
      return { _id: NID, restaurantId: RID, status: 'read' };
    });
    try {
      const res = mockRes();
      await ctrl.read(mockReq({ params: { restaurantId: RID, id: NID } }), res, (e) => { throw e; });
      assert.equal(res.statusCode, 200);
      assert.ok(capturedFilter?.restaurantId != null, 'findOneAndUpdate filter must include restaurantId');
      assert.equal(String(capturedFilter.restaurantId), RID);
    } finally { spy.mock.restore(); }
  });

  it('route guard: mismatched req.params.restaurantId → 403', () => {
    // Mirror the requireOwnRestaurant guard logic from notification.routes.js.
    function requireOwnRestaurant(req, res, next) {
      if (String(req.user?.restaurantId) !== String(req.params.restaurantId)) {
        return res.status(403).json({ error: 'Forbidden' });
      }
      next();
    }
    const WRONG_RID = '000000000000000000000000';
    const res = mockRes();
    let nextCalled = false;
    requireOwnRestaurant(
      { user: { restaurantId: RID }, params: { restaurantId: WRONG_RID } },
      res,
      () => { nextCalled = true; },
    );
    assert.equal(res.statusCode, 403);
    assert.equal(res.body?.error, 'Forbidden');
    assert.equal(nextCalled, false, 'next should not be called on mismatch');
  });

  it('route guard: matching req.params.restaurantId → calls next()', () => {
    function requireOwnRestaurant(req, res, next) {
      if (String(req.user?.restaurantId) !== String(req.params.restaurantId)) {
        return res.status(403).json({ error: 'Forbidden' });
      }
      next();
    }
    const res = mockRes();
    let nextCalled = false;
    requireOwnRestaurant(
      { user: { restaurantId: RID }, params: { restaurantId: RID } },
      res,
      () => { nextCalled = true; },
    );
    assert.equal(nextCalled, true, 'next should be called when restaurantIds match');
    assert.equal(res.statusCode, 200, 'status should remain 200');
  });

  it('POST /read-all clears all unread and returns { ok: true }', async () => {
    const spy = mock.method(Notification, 'updateMany', async () => ({ modifiedCount: 3 }));
    try {
      const res = mockRes();
      await ctrl.readAll(mockReq(), res, (e) => { throw e; });
      assert.equal(res.statusCode, 200);
      assert.equal(res.body.ok, true);
    } finally { spy.mock.restore(); }
  });

  it('POST /read-all with zero unread still returns { ok: true }', async () => {
    const spy = mock.method(Notification, 'updateMany', async () => ({ modifiedCount: 0 }));
    try {
      const res = mockRes();
      await ctrl.readAll(mockReq(), res, (e) => { throw e; });
      assert.equal(res.statusCode, 200);
      assert.equal(res.body.ok, true);
    } finally { spy.mock.restore(); }
  });

  it('PATCH settings merges per-type fields without wiping prior keys', async () => {
    // Simulates two sequential PATCHes: first disables bill_asked.enabled,
    // second mutes bill_asked.sound — both fields must survive together.
    let persisted = {};

    const spy = mock.method(Restaurant, 'findById', async () => ({
      settings: { notifications: JSON.parse(JSON.stringify(persisted)) },
      markModified() {},
      async save() { persisted = JSON.parse(JSON.stringify(this.settings.notifications)); },
    }));

    try {
      // First PATCH: set bill_asked.enabled = false
      const res1 = mockRes();
      await ctrl.patchSettings(
        { params: { restaurantId: RID }, body: { types: { bill_asked: { enabled: false } } } },
        res1,
        (e) => { throw e; },
      );
      assert.equal(res1.statusCode, 200);

      // Second PATCH: set bill_asked.sound = false — must NOT wipe enabled:false
      const res2 = mockRes();
      await ctrl.patchSettings(
        { params: { restaurantId: RID }, body: { types: { bill_asked: { sound: false } } } },
        res2,
        (e) => { throw e; },
      );
      assert.equal(res2.statusCode, 200);

      const t = res2.body.settings.types.bill_asked;
      assert.equal(t.enabled, false, 'enabled:false from first PATCH must survive second PATCH');
      assert.equal(t.sound, false, 'sound:false from second PATCH must be applied');
    } finally {
      spy.mock.restore();
    }
  });
});
