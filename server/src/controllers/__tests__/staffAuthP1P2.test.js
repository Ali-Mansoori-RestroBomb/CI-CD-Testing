// The P1/P2 tail of the team-login audit: the branch picker, self-service
// password reset for team members, and the seniority gaps a manager could walk
// through.

import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import nodemailer from 'nodemailer';
import { MongoMemoryServer } from 'mongodb-memory-server';

process.env.JWT_SECRET = process.env.JWT_SECRET || 'x'.repeat(40);
// The OTP paths refuse to run without a configured mailer. These must be set
// before email.service.js is imported — it reads them at module scope.
process.env.SMTP_HOST = process.env.SMTP_HOST || 'smtp.example.com';
process.env.SMTP_USER = process.env.SMTP_USER || 'u';
process.env.SMTP_PASS = process.env.SMTP_PASS || 'p';
process.env.SMTP_FROM = process.env.SMTP_FROM || 'no-reply@example.com';

/**
 * Mail the service tried to send.
 *
 * Stubbed at `nodemailer.createTransport` rather than at the service's own
 * export: an ES module namespace is frozen, so the export cannot be redefined.
 * nodemailer is CJS, its default export is an ordinary object, and the service
 * builds its transport lazily on first use — so patching here reaches it.
 */
const outbox = [];
nodemailer.createTransport = () => ({
  sendMail: async (mail) => { outbox.push(mail); return { messageId: 'stub' }; },
});

/** The six digits the service actually put in the email. */
const lastOtp = () => /reset code is: (\d{6})/.exec(outbox.at(-1)?.text || '')?.[1];

let mongod, Staff, Session, Restaurant, staffCtrl, authCtrl, hashPassword, comparePassword;

before(async () => {
  mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongod.getUri());
  Staff = (await import('../../models/Staff.js')).default;
  Session = (await import('../../models/Session.js')).default;
  Restaurant = (await import('../../models/Restaurant.js')).default;
  staffCtrl = await import('../staff.controller.js');
  authCtrl = await import('../auth.controller.js');
  ({ hashPassword, comparePassword } = await import('../../services/auth.service.js'));
});
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

beforeEach(async () => {
  await Promise.all([Staff.deleteMany({}), Session.deleteMany({}), Restaurant.deleteMany({})]);
  outbox.length = 0;
});

const mkRes = () => ({
  code: 200, body: null, cookies: [],
  status(c) { this.code = c; return this; },
  json(b) { this.body = b; return this; },
  cookie(...a) { this.cookies.push(a); return this; },
  clearCookie() { return this; },
});
const throwNext = (e) => { throw e; };
const loginReq = (body) => ({ body, headers: {}, ip: '1.1.1.1' });

async function mkBranch(name, email = `o${Math.random()}@x.com`) {
  return Restaurant.create({
    name,
    owner: { name: 'O', email, phone: `9${Math.floor(Math.random() * 1e9)}`, passwordHash: 'x' },
    plan: { tier: 'growth', isActive: true },
  });
}

// ── Branch picker ───────────────────────────────────────────────────────────

describe('same email AND password at two branches', () => {
  test('asks which branch, issuing no token', async () => {
    const [a, b] = await Promise.all([mkBranch('9 Teas Andheri'), mkBranch('9 Teas Bandra')]);
    const shared = await hashPassword('same-pass');
    await Staff.create({ restaurantId: a._id, email: 'ravi@x.com', role: 'manager', passwordHash: shared });
    await Staff.create({ restaurantId: b._id, email: 'ravi@x.com', role: 'cashier', passwordHash: shared });

    const res = mkRes();
    await authCtrl.login(loginReq({ email: 'ravi@x.com', password: 'same-pass' }), res, throwNext);

    assert.equal(res.code, 200);
    assert.equal(res.body.needsBranch, true);
    assert.equal(res.body.user, undefined, 'a token was issued before the branch was chosen');
    assert.equal(res.cookies.length, 0, 'a cookie was set before the branch was chosen');
    assert.deepEqual(
      res.body.branches.map((x) => x.name).sort(),
      ['9 Teas Andheri', '9 Teas Bandra']
    );
    assert.deepEqual(res.body.branches.map((x) => x.role).sort(), ['cashier', 'manager']);
    assert.equal(await Session.countDocuments({}), 0);
  });

  test('the second round-trip signs into the branch that was picked', async () => {
    const [a, b] = await Promise.all([mkBranch('Branch A'), mkBranch('Branch B')]);
    const shared = await hashPassword('same-pass');
    await Staff.create({ restaurantId: a._id, email: 'ravi@x.com', role: 'manager', passwordHash: shared });
    await Staff.create({ restaurantId: b._id, email: 'ravi@x.com', role: 'cashier', passwordHash: shared });

    const res = mkRes();
    await authCtrl.login(
      loginReq({ email: 'ravi@x.com', password: 'same-pass', restaurantId: b._id.toString() }),
      res, throwNext
    );

    assert.equal(res.code, 200);
    assert.equal(res.body.needsBranch, undefined);
    assert.equal(String(res.body.user.restaurantId), String(b._id));
    assert.equal(res.body.user.role, 'cashier');
    assert.equal(res.cookies.length, 1);
  });

  test('a wrong password never discloses a branch list', async () => {
    const [a, b] = await Promise.all([mkBranch('Branch A'), mkBranch('Branch B')]);
    const shared = await hashPassword('same-pass');
    await Staff.create({ restaurantId: a._id, email: 'ravi@x.com', role: 'manager', passwordHash: shared });
    await Staff.create({ restaurantId: b._id, email: 'ravi@x.com', role: 'cashier', passwordHash: shared });

    const res = mkRes();
    await authCtrl.login(loginReq({ email: 'ravi@x.com', password: 'nope' }), res, throwNext);
    assert.equal(res.code, 401);
    assert.equal(res.body.branches, undefined);
  });

  test('picking a branch the password does not open is refused', async () => {
    const [a, b] = await Promise.all([mkBranch('Branch A'), mkBranch('Branch B')]);
    await Staff.create({ restaurantId: a._id, email: 'ravi@x.com', role: 'manager', passwordHash: await hashPassword('a-pass') });
    await Staff.create({ restaurantId: b._id, email: 'ravi@x.com', role: 'cashier', passwordHash: await hashPassword('b-pass') });

    const res = mkRes();
    await authCtrl.login(
      loginReq({ email: 'ravi@x.com', password: 'a-pass', restaurantId: b._id.toString() }),
      res, throwNext
    );
    assert.equal(res.code, 401);
  });

  test('a deactivated twin does not trigger the picker', async () => {
    const [a, b] = await Promise.all([mkBranch('Branch A'), mkBranch('Branch B')]);
    const shared = await hashPassword('same-pass');
    await Staff.create({ restaurantId: a._id, email: 'ravi@x.com', role: 'manager', passwordHash: shared, isActive: false });
    await Staff.create({ restaurantId: b._id, email: 'ravi@x.com', role: 'cashier', passwordHash: shared });

    const res = mkRes();
    await authCtrl.login(loginReq({ email: 'ravi@x.com', password: 'same-pass' }), res, throwNext);
    assert.equal(res.code, 200);
    assert.equal(res.body.needsBranch, undefined);
    assert.equal(String(res.body.user.restaurantId), String(b._id));
  });
});

// ── Owner sign-in no longer gated on the role chip ──────────────────────────

describe('the "Log in as" chip', () => {
  test('does not turn an owner away', async () => {
    await Restaurant.create({
      name: 'Solo', owner: { name: 'O', email: 'chip@x.com', phone: '911', passwordHash: await hashPassword('owner-pass') },
      plan: { tier: 'growth', isActive: true },
    });
    const res = mkRes();
    await authCtrl.login(loginReq({ email: 'chip@x.com', password: 'owner-pass', role: 'manager' }), res, throwNext);
    assert.equal(res.code, 200);
    assert.equal(res.body.user.role, 'owner');
  });
});

// ── Password reset for team members ─────────────────────────────────────────

describe('forgot password', () => {
  test('reaches a team member, and the new password signs them in', async () => {
    const r = await mkBranch('Branch A');
    const s = await Staff.create({
      restaurantId: r._id, email: 'cook@x.com', role: 'kitchen', passwordHash: await hashPassword('old-pass'),
    });
    await Session.create({ userId: s._id, userModel: 'Staff', restaurantId: r._id, tokenHash: 'cook-hash' });

    const ask = mkRes();
    await authCtrl.requestPasswordReset(loginReq({ email: 'cook@x.com' }), ask, throwNext);
    assert.equal(ask.code, 200);
    assert.equal(outbox.length, 1, 'no reset code was sent to the team member');
    assert.equal(outbox[0].to, 'cook@x.com');

    const reset = mkRes();
    await authCtrl.resetPasswordWithOtp(
      loginReq({ email: 'cook@x.com', otp: lastOtp(), newPassword: 'brand-new-pass' }), reset, throwNext
    );
    assert.equal(reset.code, 200);

    const after = await Staff.findById(s._id).lean();
    assert.equal(await comparePassword('brand-new-pass', after.passwordHash), true);
    assert.equal(after.otpCode, undefined, 'the used code was left behind');

    // A password change must end every live session on the account.
    assert.equal((await Session.findOne({ tokenHash: 'cook-hash' }).lean()).isRevoked, true);

    const back = mkRes();
    await authCtrl.login(loginReq({ email: 'cook@x.com', password: 'brand-new-pass' }), back, throwNext);
    assert.equal(back.code, 200);
  });

  test('unlocks every branch the address holds, since the inbox is the proof', async () => {
    const [a, b] = await Promise.all([mkBranch('Branch A'), mkBranch('Branch B')]);
    const [sa, sb] = await Promise.all([
      Staff.create({ restaurantId: a._id, email: 'both@x.com', role: 'manager', passwordHash: await hashPassword('a-pass') }),
      Staff.create({ restaurantId: b._id, email: 'both@x.com', role: 'cashier', passwordHash: await hashPassword('b-pass') }),
    ]);

    await authCtrl.requestPasswordReset(loginReq({ email: 'both@x.com' }), mkRes(), throwNext);
    const reset = mkRes();
    await authCtrl.resetPasswordWithOtp(
      loginReq({ email: 'both@x.com', otp: lastOtp(), newPassword: 'one-new-pass' }), reset, throwNext
    );
    assert.equal(reset.code, 200);

    for (const s of [sa, sb]) {
      const after = await Staff.findById(s._id).lean();
      assert.equal(await comparePassword('one-new-pass', after.passwordHash), true);
    }
    // Identical credentials at both branches now — so the picker takes over.
    const back = mkRes();
    await authCtrl.login(loginReq({ email: 'both@x.com', password: 'one-new-pass' }), back, throwNext);
    assert.equal(back.body.needsBranch, true);
  });

  test('rejects a wrong code and does not change the password', async () => {
    const r = await mkBranch('Branch A');
    const s = await Staff.create({
      restaurantId: r._id, email: 'cook2@x.com', role: 'kitchen', passwordHash: await hashPassword('old-pass'),
    });
    await authCtrl.requestPasswordReset(loginReq({ email: 'cook2@x.com' }), mkRes(), throwNext);

    const reset = mkRes();
    await authCtrl.resetPasswordWithOtp(
      loginReq({ email: 'cook2@x.com', otp: '000000', newPassword: 'brand-new-pass' }), reset, throwNext
    );
    assert.equal(reset.code, 401);
    const after = await Staff.findById(s._id).lean();
    assert.equal(await comparePassword('old-pass', after.passwordHash), true);
    assert.equal(after.otpAttempts, 1);
  });

  test('finds an owner whose stored email is cased differently', async () => {
    await Restaurant.create({
      name: 'Mixed Case', owner: { name: 'O', email: 'Foo@X.com', phone: '922', passwordHash: 'x' },
      plan: { tier: 'growth', isActive: true },
    });
    await authCtrl.requestPasswordReset(loginReq({ email: 'foo@x.com' }), mkRes(), throwNext);
    assert.equal(outbox.length, 1, 'the owner could log in but never reset');
  });

  test('says nothing about an address that has no account', async () => {
    const res = mkRes();
    await authCtrl.requestPasswordReset(loginReq({ email: 'nobody@x.com' }), res, throwNext);
    assert.equal(res.code, 200);
    assert.equal(outbox.length, 0);
  });
});

// ── Seniority ───────────────────────────────────────────────────────────────

describe('what a manager may do to a senior account', () => {
  let rid, accountant, managerB, cashier, managerSelf;

  beforeEach(async () => {
    const r = await mkBranch('Branch A');
    rid = r._id.toString();
    [accountant, managerB, cashier, managerSelf] = await Promise.all([
      Staff.create({ restaurantId: r._id, email: 'acc@x.com', role: 'accountant', passwordHash: 'h' }),
      Staff.create({ restaurantId: r._id, email: 'mgr-b@x.com', role: 'manager', passwordHash: 'h' }),
      Staff.create({ restaurantId: r._id, email: 'cash@x.com', role: 'cashier', passwordHash: 'h' }),
      Staff.create({ restaurantId: r._id, email: 'mgr-a@x.com', role: 'manager', passwordHash: 'h' }),
    ]);
  });

  const asManager = (staffId, body = {}) => ({
    user: { id: managerSelf._id.toString(), role: 'manager', restaurantId: rid },
    params: { restaurantId: rid, staffId: staffId.toString() },
    body,
  });

  test('cannot reset an accountant password', async () => {
    const res = mkRes();
    await staffCtrl.updateStaff(asManager(accountant._id, { password: 'takeover-pass' }), res, throwNext);
    assert.equal(res.code, 403);
    const after = await Staff.findById(accountant._id).lean();
    assert.equal(after.passwordHash, 'h', 'the accountant password was overwritten');
  });

  test('cannot reset another manager password', async () => {
    const res = mkRes();
    await staffCtrl.updateStaff(asManager(managerB._id, { password: 'takeover-pass' }), res, throwNext);
    assert.equal(res.code, 403);
  });

  test('cannot remove an accountant or another manager', async () => {
    for (const target of [accountant, managerB]) {
      const res = mkRes();
      await staffCtrl.remove(asManager(target._id), res, throwNext);
      assert.equal(res.code, 403);
      assert.ok(await Staff.findById(target._id));
    }
  });

  test('can still manage a cashier', async () => {
    const edit = mkRes();
    await staffCtrl.updateStaff(asManager(cashier._id, { name: 'Renamed' }), edit, throwNext);
    assert.equal(edit.code, 200);

    const del = mkRes();
    await staffCtrl.remove(asManager(cashier._id), del, throwNext);
    assert.equal(del.code, 200);
    assert.equal(await Staff.findById(cashier._id), null);
  });

  test('can still change their own password', async () => {
    const res = mkRes();
    await staffCtrl.updateStaff(asManager(managerSelf._id, { password: 'my-own-pass' }), res, throwNext);
    assert.equal(res.code, 200);
  });

  test('an owner is unaffected', async () => {
    const res = mkRes();
    await staffCtrl.updateStaff(
      {
        user: { id: rid, role: 'owner', restaurantId: rid },
        params: { restaurantId: rid, staffId: accountant._id.toString() },
        body: { password: 'owner-set-pass' },
      },
      res, throwNext
    );
    assert.equal(res.code, 200);
  });
});

// ── Small ones ──────────────────────────────────────────────────────────────

describe('creating a member', () => {
  test('refuses a password under 8 characters, as editing already did', async () => {
    const r = await mkBranch('Branch A');
    const rid = r._id.toString();
    const res = mkRes();
    await staffCtrl.create(
      {
        user: { id: rid, role: 'owner', restaurantId: rid },
        params: { restaurantId: rid },
        body: { email: 'short@x.com', password: 'abc', role: 'kitchen' },
      },
      res, throwNext
    );
    assert.equal(res.code, 400);
    assert.match(res.body.error, /8 characters/);
    assert.equal(await Staff.countDocuments({ email: 'short@x.com' }), 0);
  });
});

describe('editing a member on a role preset', () => {
  test('says so instead of silently ignoring a bare role change', async () => {
    const r = await mkBranch('Branch A');
    const rid = r._id.toString();
    const CustomRole = (await import('../../models/CustomRole.js')).default;
    const preset = await CustomRole.create({
      restaurantId: r._id, name: 'Floor lead', baseRole: 'supervisor', permissions: ['orders'],
    });
    const s = await Staff.create({
      restaurantId: r._id, email: 'onpreset@x.com', role: 'supervisor',
      passwordHash: 'h', customRoleId: preset._id,
    });

    const res = mkRes();
    await staffCtrl.updateStaff(
      {
        user: { id: rid, role: 'owner', restaurantId: rid },
        params: { restaurantId: rid, staffId: s._id.toString() },
        body: { role: 'cashier' },
      },
      res, throwNext
    );
    assert.equal(res.code, 400);
    assert.match(res.body.error, /role preset/i);
    assert.equal((await Staff.findById(s._id).lean()).role, 'supervisor');
  });
});
