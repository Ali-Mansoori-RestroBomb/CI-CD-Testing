// The P1/P2 tail of the team-login audit: one live account per email address,
// moving between branches by transfer, self-service password reset for team
// members, and the seniority gaps a manager could walk through.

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
  // Build the partial unique index up front — several of these tests exist to
  // prove it bites, and index creation is otherwise async and racy.
  await Staff.syncIndexes();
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

// ── Identity: phone or email, one live account each ─────────────────────────

describe('a team member signs in with whatever they were given', () => {
  const asOwner = (rid, body) => ({
    user: { id: rid, role: 'owner', restaurantId: rid },
    params: { restaurantId: rid },
    body,
  });

  test('a phone-only member is created and can sign in by phone', async () => {
    const r = await mkBranch('Branch A');
    const rid = r._id.toString();
    const res = mkRes();
    await staffCtrl.create(
      asOwner(rid, { phone: '+91 98765 43210', password: 'password123', role: 'kitchen', name: 'Ravi' }),
      res, throwNext
    );
    assert.equal(res.code, 201);
    // Stored canonically, so the same person cannot become two accounts.
    assert.equal(res.body.phone, '9876543210');
    assert.equal(res.body.email, undefined);

    for (const typed of ['9876543210', '+91 98765 43210', '098765 43210']) {
      const back = mkRes();
      await authCtrl.login(loginReq({ email: typed, password: 'password123' }), back, throwNext);
      assert.equal(back.code, 200, `could not sign in with "${typed}"`);
      assert.equal(back.body.user.role, 'kitchen');
    }
  });

  test('two phone-only members at one restaurant both save', async () => {
    // The old {restaurantId, email} unique index indexed both as (rid, null)
    // and rejected the second.
    const r = await mkBranch('Branch A');
    const rid = r._id.toString();
    for (const phone of ['9000000001', '9000000002']) {
      const res = mkRes();
      await staffCtrl.create(asOwner(rid, { phone, password: 'password123', role: 'cashier' }), res, throwNext);
      assert.equal(res.code, 201);
    }
    assert.equal(await Staff.countDocuments({ restaurantId: r._id }), 2);
  });

  test('neither a phone nor an email is refused', async () => {
    const r = await mkBranch('Branch A');
    const res = mkRes();
    await staffCtrl.create(
      asOwner(r._id.toString(), { password: 'password123', role: 'kitchen' }), res, throwNext
    );
    assert.equal(res.code, 400);
    assert.match(res.body.error, /phone number or an email/i);
  });

  test('a phone already live elsewhere is refused, without naming the store', async () => {
    const [a, b] = await Promise.all([mkBranch('Store A'), mkBranch('Unrelated Store')]);
    await Staff.create({ restaurantId: b._id, phone: '9876500001', role: 'cashier', passwordHash: 'h' });
    const res = mkRes();
    await staffCtrl.create(
      asOwner(a._id.toString(), { phone: '9876500001', password: 'password123', role: 'cashier' }),
      res, throwNext
    );
    assert.equal(res.code, 409);
    assert.doesNotMatch(res.body.error, /Unrelated Store/);
  });

  test('within one chain it names the branch and offers a transfer', async () => {
    const gid = new mongoose.Types.ObjectId();
    const [a, b] = await Promise.all([mkBranch('9 Teas Vasai'), mkBranch('9 Teas Virar')]);
    await Promise.all([
      Restaurant.updateOne({ _id: a._id }, { $set: { groupId: gid } }),
      Restaurant.updateOne({ _id: b._id }, { $set: { groupId: gid } }),
    ]);
    await Staff.create({ restaurantId: a._id, phone: '9876500002', name: 'Ravi', role: 'manager', passwordHash: 'h' });

    const res = mkRes();
    await staffCtrl.create(
      asOwner(b._id.toString(), { phone: '9876500002', password: 'password123', role: 'manager' }),
      res, throwNext
    );
    assert.equal(res.code, 409);
    assert.equal(res.body.code, 'STAFF_IN_CHAIN');
    assert.match(res.body.error, /9 Teas Vasai/);
  });

  test('a deactivated account frees its number for reuse', async () => {
    const r = await mkBranch('Branch A');
    const rid = r._id.toString();
    await Staff.create({
      restaurantId: r._id, phone: '9876500003', role: 'cashier', passwordHash: 'h', isActive: false,
    });
    const res = mkRes();
    await staffCtrl.create(
      asOwner(rid, { phone: '9876500003', password: 'password123', role: 'cashier' }), res, throwNext
    );
    assert.equal(res.code, 201);
  });
});

// ── Transfer between branches ───────────────────────────────────────────────

describe('moving a member to another branch', () => {
  let gid, a, b, outsider, member;

  beforeEach(async () => {
    gid = new mongoose.Types.ObjectId();
    [a, b, outsider] = await Promise.all([mkBranch('Vasai'), mkBranch('Virar'), mkBranch('Someone Else')]);
    await Promise.all([
      Restaurant.updateOne({ _id: a._id }, { $set: { groupId: gid } }),
      Restaurant.updateOne({ _id: b._id }, { $set: { groupId: gid } }),
    ]);
    member = await Staff.create({
      restaurantId: a._id, phone: '9876511111', name: 'Ravi', role: 'manager', passwordHash: 'h',
    });
  });

  const asOwnerOf = (r, staffId, body = {}) => ({
    user: { id: r._id.toString(), role: 'owner', restaurantId: r._id.toString() },
    params: { restaurantId: r._id.toString(), staffId: staffId?.toString() },
    body,
  });

  test('lists only sibling branches', async () => {
    const res = mkRes();
    await staffCtrl.transferTargets(asOwnerOf(a), res, throwNext);
    assert.deepEqual(res.body.map((x) => x.name), ['Virar']);
  });

  test('a restaurant outside a chain has nowhere to send anyone', async () => {
    const res = mkRes();
    await staffCtrl.transferTargets(asOwnerOf(outsider), res, throwNext);
    assert.deepEqual(res.body, []);
  });

  test('moves the account and signs them out', async () => {
    await Session.create({ userId: member._id, userModel: 'Staff', restaurantId: a._id, tokenHash: 'ravi-hash' });
    const res = mkRes();
    await staffCtrl.transfer(asOwnerOf(a, member._id, { toRestaurantId: b._id.toString() }), res, throwNext);

    assert.equal(res.code, 200);
    const after = await Staff.findById(member._id).lean();
    assert.equal(String(after.restaurantId), String(b._id), 'they did not move');
    assert.equal((await Session.findOne({ tokenHash: 'ravi-hash' }).lean()).isRevoked, true);
    // One account still, not two.
    assert.equal(await Staff.countDocuments({ phone: '9876511111' }), 1);
  });

  test('refuses a branch outside the chain', async () => {
    const res = mkRes();
    await staffCtrl.transfer(asOwnerOf(a, member._id, { toRestaurantId: outsider._id.toString() }), res, throwNext);
    assert.equal(res.code, 403);
    assert.equal(String((await Staff.findById(member._id).lean()).restaurantId), String(a._id));
  });

  test('drops a role preset, which belongs to the branch that built it', async () => {
    const CustomRole = (await import('../../models/CustomRole.js')).default;
    const preset = await CustomRole.create({
      restaurantId: a._id, name: 'Floor lead', baseRole: 'supervisor', permissions: ['orders'],
    });
    await Staff.updateOne({ _id: member._id }, { $set: { customRoleId: preset._id, role: 'supervisor' } });

    await staffCtrl.transfer(asOwnerOf(a, member._id, { toRestaurantId: b._id.toString() }), mkRes(), throwNext);
    const after = await Staff.findById(member._id).lean();
    assert.equal(after.customRoleId, null, 'carried a preset from the old branch');
    assert.equal(after.role, 'supervisor', 'lost the base role too');
  });

  test('refuses when the destination plan does not allow that role', async () => {
    await Restaurant.updateOne({ _id: b._id }, { $set: { 'plan.tier': 'starter' } });
    await Staff.updateOne({ _id: member._id }, { $set: { role: 'supervisor' } });
    const res = mkRes();
    await staffCtrl.transfer(asOwnerOf(a, member._id, { toRestaurantId: b._id.toString() }), res, throwNext);
    assert.equal(res.code, 400);
    assert.match(res.body.error, /does not allow/i);
  });

  test('a manager cannot transfer a manager', async () => {
    const mgr = await Staff.create({
      restaurantId: a._id, phone: '9876522222', role: 'manager', passwordHash: 'h',
    });
    const res = mkRes();
    await staffCtrl.transfer(
      {
        user: { id: mgr._id.toString(), role: 'manager', restaurantId: a._id.toString() },
        params: { restaurantId: a._id.toString(), staffId: member._id.toString() },
        body: { toRestaurantId: b._id.toString() },
      },
      res, throwNext
    );
    assert.equal(res.code, 403);
  });
});

/**
 * An owner phone is NOT unique across restaurants.
 *
 * Prod has three real groups sharing one owner number — 9 Teas Cafe and 9 Teas
 * Vasai among them. Owner-by-phone used findOne, so it returned an arbitrary
 * row: sign in by number with a password both branches accept and you could
 * land in the wrong branch with nothing to show it had happened. Staff already
 * refused an ambiguous email; owners now refuse an ambiguous number.
 */
test('owner login by a phone shared across branches is refused, not guessed', async () => {
  const shared = '9987377028';
  const pass = 'samepass123';
  const hash = await hashPassword(pass);
  const mk = (name, email) => Restaurant.create({
    name,
    owner: { name, email, phone: shared, passwordHash: hash },
    plan: { tier: 'growth', isActive: true },
  });
  const a = await mk('Branch A', 'brancha@t.com');
  const b = await mk('Branch B', 'branchb@t.com');

  const res = mkRes();
  await authCtrl.login(loginReq({ email: shared, password: pass }), res, throwNext);
  assert.equal(res.code, 409);
  assert.equal(res.body.code, 'OWNER_PHONE_AMBIGUOUS');

  // The unambiguous route must still work — this cannot lock the owner out.
  const byEmail = mkRes();
  await authCtrl.login(loginReq({ email: 'brancha@t.com', password: pass }), byEmail, throwNext);
  assert.equal(byEmail.code, 200);
  assert.equal(String(byEmail.body.user.restaurantId), String(a._id));

  await Restaurant.deleteMany({ _id: { $in: [a._id, b._id] } });
});

test('a phone unique to ONE owner still signs in by number', async () => {
  const pass = 'onlyone123';
  const r = await Restaurant.create({
    name: 'Solo Branch',
    owner: { name: 'Solo', email: 'solobranch@t.com', phone: '9000000001', passwordHash: await hashPassword(pass) },
    plan: { tier: 'growth', isActive: true },
  });
  const res = mkRes();
  await authCtrl.login(loginReq({ email: '9000000001', password: pass }), res, throwNext);
  assert.equal(res.code, 200);
  assert.equal(String(res.body.user.restaurantId), String(r._id));
  await Restaurant.deleteOne({ _id: r._id });
});
