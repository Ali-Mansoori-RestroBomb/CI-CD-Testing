/**
 * Notification controller — unit tests (mocked Mongoose, no I/O).
 *
 * Calls exported handlers directly with a fake req/res. Mocks Notification
 * model methods so no DB connection is needed.
 */
import { describe, it, mock, before } from 'node:test';
import assert from 'node:assert/strict';
import Notification from '../models/Notification.js';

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
    const spy = mock.method(Notification, 'findByIdAndUpdate', async () => updatedDoc);
    try {
      const res = mockRes();
      await ctrl.read(mockReq({ params: { restaurantId: RID, id: NID } }), res, (e) => { throw e; });
      assert.equal(res.statusCode, 200);
      assert.equal(res.body.ok, true);
    } finally { spy.mock.restore(); }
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
});
