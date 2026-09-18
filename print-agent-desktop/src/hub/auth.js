// print-agent-desktop/src/hub/auth.js
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { readSnapshot } from './snapshotStore.js';

const DEFAULT_TTL_MS = 12 * 60 * 60 * 1000; // one long shift

/** Cost 8, same shape as a real hash, so a miss pays roughly what a hit pays. */
const DUMMY_HASH = bcrypt.hashSync('dummy-for-constant-time', 8);

/**
 * Staff login on the hub.
 *
 * The cloud's auth cookie belongs to the cloud origin, so the hub cannot see it and
 * has to authenticate people itself. It does that against the roster in the snapshot,
 * using the SAME bcrypt library the server uses — so a password that works on the
 * cloud works here, by construction rather than by hope.
 *
 * Sessions are opaque random tokens held in memory, not signed JWTs. There is no key
 * to manage and no token format to get wrong, and the cost — a hub restart means
 * logging in again — is a rare event during an outage that already interrupted
 * everything. Nothing here is replayable against the cloud, and nothing from the cloud
 * is replayable here.
 */
export function createAuth({ snapshotDir, ttlMs = DEFAULT_TTL_MS, now = () => Date.now() }) {
  // Deliberate: a session is never re-checked against the snapshot after it is issued,
  // so it outlives a staff deactivation or password change until its TTL lapses or the
  // device logs out explicitly. Re-reading the snapshot on every request would buy
  // little — a stale session during a live outage is a rare, bounded-by-TTL case — for
  // the cost of a filesystem read on every authenticated call.
  const sessions = new Map(); // token -> { user, expiresAt }

  const AMBIGUOUS = Symbol('ambiguous-identifier');

  const findMember = (identifier) => {
    const snap = readSnapshot(snapshotDir);
    if (!snap) return null;
    const id = String(identifier || '').trim().toLowerCase();
    if (!id) return null;
    const matches = (snap.staff || []).filter(
      (s) => String(s.email || '').toLowerCase() === id || String(s.phone || '') === id,
    );
    // The cloud rejects a duplicate email at signup (409 STAFF_EMAIL_AMBIGUOUS); the
    // snapshot is a point-in-time copy and can still contain one if two staff share an
    // address. Picking the first array entry would resolve by silent, unstable order —
    // deny instead, distinguishably, so a caller can tell a staff member why they can't
    // get in rather than just saying "wrong password".
    if (matches.length > 1) return AMBIGUOUS;
    return matches[0] || null;
  };

  return {
    async login(identifier, password) {
      const found = findMember(identifier);
      const ambiguous = found === AMBIGUOUS;
      const member = ambiguous ? null : found;
      const hasHash = typeof member?.passwordHash === 'string' && member.passwordHash.length > 0;
      // Always run exactly one bcrypt comparison — on an unknown identifier, an
      // ambiguous one, or a member whose hash is missing/null/empty — so returning
      // early never leaks over shop wifi which identifiers are real. DUMMY_HASH is a
      // timing decoy only: it must never itself be treated as a matched row's password,
      // or anyone who knows the literal plaintext could log in as any hashless account.
      const ok = await bcrypt.compare(String(password || ''), hasHash ? member.passwordHash : DUMMY_HASH);
      if (ambiguous) return { error: 'ambiguous' };
      if (!member || !hasHash || !ok) return null;

      const token = crypto.randomBytes(32).toString('hex');
      const { passwordHash, ...user } = member;
      sessions.set(token, { user, expiresAt: now() + ttlMs });
      return { token, user };
    },

    verify(token) {
      if (!token || typeof token !== 'string') return null;
      const session = sessions.get(token);
      if (!session) return null;
      if (session.expiresAt <= now()) { sessions.delete(token); return null; }
      return { user: session.user };
    },

    logout(token) { if (token) sessions.delete(token); },

    /**
     * The TTL this instance was actually configured with — exposed so the cookie
     * the login route sets can carry a matching Max-Age, rather than a second,
     * hand-copied constant that can drift from this one (see api.js's login route).
     */
    ttlMs,

    /** Drop expired sessions. Called on a timer so a long outage cannot grow the map. */
    sweep() {
      const t = now();
      for (const [token, s] of sessions) if (s.expiresAt <= t) sessions.delete(token);
    },
  };
}
