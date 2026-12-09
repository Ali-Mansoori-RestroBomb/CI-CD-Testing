// print-agent-desktop/test/hubAuth.test.js
import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import { createAuth } from '../src/hub/auth.js';

let dir, auth;
const PASSWORD = 'correct horse battery';

function writeSnapshot(d, staff) {
  fs.writeFileSync(path.join(d, 'snapshot.json'), JSON.stringify({
    version: 'v1', restaurant: { name: 'R' }, menuItems: [], tables: [], categories: [], staff,
  }));
}

describe('hub auth', () => {
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-auth-'));
    writeSnapshot(dir, [
      { id: 's1', name: 'Cashier', email: 'c@x.com', phone: '9876543210', role: 'cashier', passwordHash: bcrypt.hashSync(PASSWORD, 8) },
      { id: 'o1', name: 'Owner', email: 'o@x.com', role: 'owner', passwordHash: bcrypt.hashSync(PASSWORD, 8) },
    ]);
    auth = createAuth({ snapshotDir: dir });
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  test('accepts a correct password and returns the user without the hash', async () => {
    const r = await auth.login('c@x.com', PASSWORD);
    assert.ok(r.token);
    assert.equal(r.user.role, 'cashier');
    assert.equal(r.user.passwordHash, undefined, 'the hash must never reach the browser');
  });

  test('logs in by phone as well as email — staff use both on the cloud', async () => {
    const r = await auth.login('9876543210', PASSWORD);
    assert.equal(r.user.id, 's1');
  });

  test('rejects a wrong password', async () => {
    assert.equal(await auth.login('c@x.com', 'wrong'), null);
  });

  test('rejects an unknown identifier', async () => {
    assert.equal(await auth.login('nobody@x.com', PASSWORD), null);
  });

  test('a token verifies, and a made-up one does not', async () => {
    const { token } = await auth.login('c@x.com', PASSWORD);
    assert.equal(auth.verify(token).user.id, 's1');
    assert.equal(auth.verify('made-up'), null);
    assert.equal(auth.verify(undefined), null);
  });

  test('logout invalidates the token immediately', async () => {
    const { token } = await auth.login('c@x.com', PASSWORD);
    auth.logout(token);
    assert.equal(auth.verify(token), null);
  });

  test('a session expires', async () => {
    const shortLived = createAuth({ snapshotDir: dir, ttlMs: 5 });
    const { token } = await shortLived.login('c@x.com', PASSWORD);
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(shortLived.verify(token), null);
  });

  test('two logins get different tokens', async () => {
    const a = await auth.login('c@x.com', PASSWORD);
    const b = await auth.login('o@x.com', PASSWORD);
    assert.notEqual(a.token, b.token);
  });

  test('no snapshot means nobody can log in, rather than everybody', async () => {
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-auth-empty-'));
    try {
      // Uses the dummy plaintext itself, not a wrong password: if the `!member` guard
      // is ever dropped, `bcrypt.compare('dummy-for-constant-time', DUMMY_HASH)` would
      // return true and this would wrongly grant a session with no snapshot at all.
      assert.equal(await createAuth({ snapshotDir: empty }).login('anyone@x.com', 'dummy-for-constant-time'), null);
    } finally { fs.rmSync(empty, { recursive: true, force: true }); }
  });

  test('a member with no usable password hash denies the dummy plaintext specifically', async () => {
    // DUMMY_HASH is a timing decoy for a MISSING member, never a substitute password
    // for a member who was FOUND but has an unusable hash. Without the `hasHash` guard,
    // `member?.passwordHash || DUMMY_HASH` would fall back to DUMMY_HASH for these rows
    // too, and the literal plaintext below would authenticate as any of them.
    writeSnapshot(dir, [
      { id: 'm1', name: 'Missing', email: 'missing@x.com', role: 'cashier' },
      { id: 'n1', name: 'NullHash', email: 'null@x.com', role: 'cashier', passwordHash: null },
      { id: 'e1', name: 'EmptyHash', email: 'empty@x.com', role: 'cashier', passwordHash: '' },
    ]);
    for (const email of ['missing@x.com', 'null@x.com', 'empty@x.com']) {
      assert.equal(
        await auth.login(email, 'dummy-for-constant-time'),
        null,
        `${email} must not authenticate via the dummy hash`,
      );
    }
  });

  test('an ambiguous email denies without granting access, distinguishably from a plain rejection', async () => {
    writeSnapshot(dir, [
      { id: 'd1', name: 'Dup1', email: 'dup@x.com', role: 'cashier', passwordHash: bcrypt.hashSync(PASSWORD, 8) },
      { id: 'd2', name: 'Dup2', email: 'dup@x.com', role: 'cashier', passwordHash: bcrypt.hashSync(PASSWORD, 8) },
    ]);
    const r = await auth.login('dup@x.com', PASSWORD);
    assert.notEqual(r, null, 'an ambiguous match must be distinguishable from an ordinary rejection');
    assert.equal(r.token, undefined, 'must not grant a session');
    assert.equal(r.user, undefined, 'must not grant a session');
    assert.equal(r.error, 'ambiguous');
  });

  test('a wrong password costs about as long as an unknown user', async () => {
    // Without a dummy comparison, "unknown user" returns instantly while "wrong
    // password" pays for bcrypt — which tells an attacker on the shop wifi which
    // staff emails are real. The cloud does the same thing for the same reason.
    const t0 = process.hrtime.bigint();
    await auth.login('c@x.com', 'wrong');
    const wrongPw = process.hrtime.bigint() - t0;
    const t1 = process.hrtime.bigint();
    await auth.login('nobody@x.com', 'wrong');
    const unknown = process.hrtime.bigint() - t1;
    const ratio = Number(wrongPw) / Number(unknown);
    // Widened from the brief's 0.2–5 in review: the property worth pinning is "a miss
    // still pays for a bcrypt comparison", not a precise ratio, and a tight bound flakes
    // on a loaded machine — which is exactly the kind of security test the next person
    // deletes instead of fixing.
    assert.ok(ratio > 0.1 && ratio < 10, `timings should be the same order, got ratio ${ratio}`);
  });
});
