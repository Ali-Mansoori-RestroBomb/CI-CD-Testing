// Controller-level tests with fake req/res, in the style of
// cms.controller.test.js. What is under test is who each login admits.

import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

const PASSWORD = 'correct-horse-battery';

describe('admin logins', () => {
  let mongoServer, Admin, ctrl, hashPassword;

  before(async () => {
    process.env.JWT_SECRET = 'test-secret-at-least-32-chars-long-yes';
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Admin = (await import('../models/Admin.js')).default;
    ({ hashPassword } = await import('../services/auth.service.js'));
    ctrl = await import('./auth.controller.js');
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await Admin.deleteMany({});
  });

  async function makeAdmin(username, role, permissions) {
    return Admin.create({
      username,
      email: `${username}@example.com`,
      displayName: username,
      passwordHash: await hashPassword(PASSWORD),
      role,
      permissions,
      mustChangePassword: false,
    });
  }

  function fakeRes() {
    return {
      _status: 200, _body: undefined, _cookies: {},
      status(s) { this._status = s; return this; },
      json(b) { this._body = b; return this; },
      cookie(name, value) { this._cookies[name] = value; return this; },
    };
  }

  async function signIn(handler, username) {
    const res = fakeRes();
    const errors = [];
    await handler(
      { body: { username, password: PASSWORD }, ip: '127.0.0.1', headers: {} },
      res,
      (e) => errors.push(e),
    );
    assert.deepEqual(errors, [], 'the controller must not pass an error to next()');
    return res;
  }

  describe('superadminLogin', () => {
    test('refuses a writer holding only content', async () => {
      await makeAdmin('writer', 'support', ['content']);
      const res = await signIn(ctrl.superadminLogin, 'writer');
      assert.equal(res._status, 403);
      assert.equal(res._body.error, 'This account is for the website CMS. Sign in at cms.restrobomb.com.');
      assert.equal(res._cookies.rb_auth, undefined, 'a refused login sets no session cookie');
    });

    test('refuses an editor holding both website permissions', async () => {
      await makeAdmin('editor', 'sales', ['content', 'content_publish']);
      const res = await signIn(ctrl.superadminLogin, 'editor');
      assert.equal(res._status, 403);
    });

    test('still admits root', async () => {
      await makeAdmin('boss', 'root', []);
      const res = await signIn(ctrl.superadminLogin, 'boss');
      assert.equal(res._status, 200);
      assert.equal(res._body.user.role, 'root');
      assert.ok(res._cookies.rb_auth);
    });

    test('still admits an admin holding a platform module alongside content', async () => {
      await makeAdmin('mixed', 'support', ['dashboard', 'content']);
      const res = await signIn(ctrl.superadminLogin, 'mixed');
      assert.equal(res._status, 200);
    });

    test('still backfills an admin with no permissions', async () => {
      await makeAdmin('legacy', 'support', []);
      const res = await signIn(ctrl.superadminLogin, 'legacy');
      assert.equal(res._status, 200);
      const after = await Admin.findOne({ username: 'legacy' }).lean();
      assert.ok(after.permissions.includes('dashboard'));
    });

    test('a refused login does not record a sign-in', async () => {
      await makeAdmin('writer2', 'support', ['content']);
      await signIn(ctrl.superadminLogin, 'writer2');
      const after = await Admin.findOne({ username: 'writer2' }).lean();
      assert.equal(after.lastLoginAt, null);
    });
  });
});
