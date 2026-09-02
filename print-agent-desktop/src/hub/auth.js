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
  const sessions = new Map(); // token -> { user, expiresAt }

  const findMember = (identifier) => {
    const snap = readSnapshot(snapshotDir);
    if (!snap) return null;
    const id = String(identifier || '').trim().toLowerCase();
    if (!id) return null;
    return (snap.staff || []).find(
      (s) => String(s.email || '').toLowerCase() === id || String(s.phone || '') === id,
    ) || null;
  };

  return {
    async login(identifier, password) {
      const member = findMember(identifier);
      // Always run a comparison, even on a miss: returning instantly for an unknown
      // email tells anyone on the shop wifi which staff addresses are real.
      const ok = await bcrypt.compare(String(password || ''), member?.passwordHash || DUMMY_HASH);
      if (!member || !ok) return null;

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

    /** Drop expired sessions. Called on a timer so a long outage cannot grow the map. */
    sweep() {
      const t = now();
      for (const [token, s] of sessions) if (s.expiresAt <= t) sessions.delete(token);
    },
  };
}
