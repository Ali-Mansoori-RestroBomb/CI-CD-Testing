// The three P0s in the team-login path, against a real DB.
//
// 1. Removing a member must end their live sessions. `authenticate` only ever
//    checks the Session row, never that the Staff doc still exists, so a
//    delete that leaves the session alive keeps a fired member signed in.
// 2. Staff login must resolve to the branch whose password was typed. The
//    unique index is {restaurantId, email}, so one person legitimately holds an
//    account at several branches of a chain.
// 3. Registration must keep the email the owner typed — losing it leaves them
//    with no way back in once the signup token expires.

import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

process.env.JWT_SECRET = process.env.JWT_SECRET || 'x'.repeat(40);

let mongod, Staff, Session, Restaurant, staffCtrl, authCtrl, hashPassword;

before(async () => {
  mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongod.getUri());
  Staff = (await import('../../models/Staff.js')).default;
  Session = (await import('../../models/Session.js')).default;
  Restaurant = (await import('../../models/Restaurant.js')).default;
  staffCtrl = await import('../staff.controller.js');
  authCtrl = await import('../auth.controller.js');
  ({ hashPassword } = await import('../../services/auth.service.js'));
});
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

beforeEach(async () => {
  await Promise.all([Staff.deleteMany({}), Session.deleteMany({}), Restaurant.deleteMany({})]);
});

const mkRes = () => ({
  code: 200, body: null, cookies: [],
  status(c) { this.code = c; return this; },
  json(b) { this.body = b; return this; },
  cookie(...a) { this.cookies.push(a); return this; },
  clearCookie() { return this; },
});

const throwNext = (e) => { throw e; };

async function mkBranch(name, email) {
  return Restaurant.create({
    name,
    owner: { name: 'O', email, phone: `9${Math.floor(Math.random() * 1e9)}`, passwordHash: 'x' },
    plan: { tier: 'growth', isActive: true },
  });
}

const loginReq = (body) => ({ body, headers: {}, ip: '1.1.1.1' });

// ── P0 #1 ───────────────────────────────────────────────────────────────────

describe('removing a team member', () => {
  test('revokes their live sessions', async () => {
    const r = await mkBranch('Nine Teas', 'o1@x.com');
    const rid = r._id.toString();
    const staff = await Staff.create({
      restaurantId: r._id, email: 'fired@x.com', role: 'manager',
      passwordHash: await hashPassword('password123'),
    });
    await Session.create({
      userId: staff._id, userModel: 'Staff', restaurantId: r._id, tokenHash: 'live-token-hash',
    });

    const res = mkRes();
    await staffCtrl.remove(
      { user: { id: rid, role: 'owner', restaurantId: rid }, params: { restaurantId: rid, staffId: staff._id.toString() } },
      res,
      throwNext
    );

    assert.equal(res.code, 200);
    const session = await Session.findOne({ tokenHash: 'live-token-hash' }).lean();
    assert.equal(session.isRevoked, true, 'the fired member kept a usable session');
    assert.ok(session.revokedAt instanceof Date);
  });

  test('leaves other members signed in', async () => {
    const r = await mkBranch('Nine Teas', 'o2@x.com');
    const rid = r._id.toString();
    const [gone, stays] = await Promise.all([
      Staff.create({ restaurantId: r._id, email: 'gone@x.com', role: 'cashier', passwordHash: 'h' }),
      Staff.create({ restaurantId: r._id, email: 'stays@x.com', role: 'cashier', passwordHash: 'h' }),
    ]);
    await Session.create({ userId: gone._id, userModel: 'Staff', restaurantId: r._id, tokenHash: 'gone-hash' });
    await Session.create({ userId: stays._id, userModel: 'Staff', restaurantId: r._id, tokenHash: 'stays-hash' });

    await staffCtrl.remove(
      { user: { id: rid, role: 'owner', restaurantId: rid }, params: { restaurantId: rid, staffId: gone._id.toString() } },
      mkRes(),
      throwNext
    );

    assert.equal((await Session.findOne({ tokenHash: 'gone-hash' }).lean()).isRevoked, true);
    assert.equal((await Session.findOne({ tokenHash: 'stays-hash' }).lean()).isRevoked, false);
  });
});

// ── P0 #2 ───────────────────────────────────────────────────────────────────

describe('one email, several branches', () => {
  test('each branch password signs into that branch', async () => {
    const [a, b] = await Promise.all([mkBranch('9 Teas Andheri', 'a@x.com'), mkBranch('9 Teas Bandra', 'b@x.com')]);
    await Staff.create({ restaurantId: a._id, email: 'ravi@x.com', role: 'manager', passwordHash: await hashPassword('andheri-pass') });
    await Staff.create({ restaurantId: b._id, email: 'ravi@x.com', role: 'cashier', passwordHash: await hashPassword('bandra-pass') });

    const resA = mkRes();
    await authCtrl.login(loginReq({ email: 'ravi@x.com', password: 'andheri-pass' }), resA, throwNext);
    assert.equal(resA.code, 200);
    assert.equal(String(resA.body.user.restaurantId), String(a._id), 'signed into the wrong branch');
    assert.equal(resA.body.user.role, 'manager');

    const resB = mkRes();
    await authCtrl.login(loginReq({ email: 'ravi@x.com', password: 'bandra-pass' }), resB, throwNext);
    assert.equal(resB.code, 200);
    assert.equal(String(resB.body.user.restaurantId), String(b._id), 'signed into the wrong branch');
    assert.equal(resB.body.user.role, 'cashier');
  });

  test('a deactivated account at one branch does not block an active one at another', async () => {
    const [a, b] = await Promise.all([mkBranch('Branch A', 'a2@x.com'), mkBranch('Branch B', 'b2@x.com')]);
    await Staff.create({
      restaurantId: a._id, email: 'moved@x.com', role: 'cashier',
      passwordHash: await hashPassword('old-pass'), isActive: false,
    });
    await Staff.create({
      restaurantId: b._id, email: 'moved@x.com', role: 'cashier',
      passwordHash: await hashPassword('new-pass'),
    });

    const res = mkRes();
    await authCtrl.login(loginReq({ email: 'moved@x.com', password: 'new-pass' }), res, throwNext);
    assert.equal(res.code, 200);
    assert.equal(String(res.body.user.restaurantId), String(b._id));
  });

  test('a deactivated account still reports deactivated, not bad password', async () => {
    const a = await mkBranch('Branch A', 'a3@x.com');
    await Staff.create({
      restaurantId: a._id, email: 'off@x.com', role: 'cashier',
      passwordHash: await hashPassword('their-pass'), isActive: false,
    });

    const res = mkRes();
    await authCtrl.login(loginReq({ email: 'off@x.com', password: 'their-pass' }), res, throwNext);
    assert.equal(res.code, 403);
    assert.match(res.body.error, /deactivated/i);
  });

  test('a wrong password is still rejected', async () => {
    const a = await mkBranch('Branch A', 'a4@x.com');
    await Staff.create({ restaurantId: a._id, email: 'someone@x.com', role: 'kitchen', passwordHash: await hashPassword('right-pass') });

    const res = mkRes();
    await authCtrl.login(loginReq({ email: 'someone@x.com', password: 'wrong-pass' }), res, throwNext);
    assert.equal(res.code, 401);
  });
});

// ── P0 #3 ───────────────────────────────────────────────────────────────────

describe('owner registration', () => {
  test('keeps the email the owner typed, and it signs them back in', async () => {
    const res = mkRes();
    await authCtrl.register(loginReq({
      ownerName: 'Sahil', email: 'Real.Owner@Gmail.com', phone: '9876543210',
      password: 'password123', restaurantName: 'Corner Cafe',
    }), res, throwNext);
    assert.equal(res.code, 201);

    const saved = await Restaurant.findOne({ name: 'Corner Cafe' }).lean();
    assert.equal(saved.owner.email, 'Real.Owner@Gmail.com', 'the typed email was thrown away');

    const back = mkRes();
    await authCtrl.login(loginReq({ email: 'Real.Owner@Gmail.com', password: 'password123' }), back, throwNext);
    assert.equal(back.code, 200);
    assert.equal(back.body.user.role, 'owner');
  });

  test('falls back to the phone placeholder when no email is given', async () => {
    const res = mkRes();
    await authCtrl.register(loginReq({
      ownerName: 'Sahil', phone: '9876500000', password: 'password123', restaurantName: 'No Email Cafe',
    }), res, throwNext);
    assert.equal(res.code, 201);

    const saved = await Restaurant.findOne({ name: 'No Email Cafe' }).lean();
    assert.match(saved.owner.email, /@placeholder\.restrobomb\.com$/);

    // Phone sign-in is the only way back into a placeholder account.
    const back = mkRes();
    await authCtrl.login(loginReq({ email: '9876500000', password: 'password123' }), back, throwNext);
    assert.equal(back.code, 200);
  });

  test('refuses a second signup on the same email', async () => {
    const first = mkRes();
    await authCtrl.register(loginReq({
      ownerName: 'A', email: 'dup@x.com', phone: '9800000001', password: 'password123', restaurantName: 'First',
    }), first, throwNext);
    assert.equal(first.code, 201);

    const second = mkRes();
    await authCtrl.register(loginReq({
      ownerName: 'B', email: 'DUP@x.com', phone: '9800000002', password: 'password123', restaurantName: 'Second',
    }), second, throwNext);
    assert.equal(second.code, 409);
  });
});
