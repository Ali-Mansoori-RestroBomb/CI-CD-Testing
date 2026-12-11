/**
 * Table-session owner tokens (PERF-032).
 *
 * The token handed to the diner who opened a table session is 32 random bytes,
 * so a fast hash is as safe as a slow one — there is nothing to brute-force.
 * bcrypt here was pure CPU on the single event loop, paid on every QR scan.
 * Same reasoning as login sessions, which already store a sha256 `tokenHash`.
 *
 * New hashes are tagged `sha256:<hex>`. Sessions opened before this change hold
 * bcrypt hashes (`$2…`) and still verify, so nobody loses their table mid-meal
 * on deploy; those sessions age out as tables are settled.
 *
 * Do NOT use this for low-entropy secrets (PINs, passwords) — those stay bcrypt.
 */
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';

const PREFIX = 'sha256:';

export function hashOwnerToken(token) {
  return PREFIX + crypto.createHash('sha256').update(String(token)).digest('hex');
}

/** @returns {Promise<boolean>} */
export async function verifyOwnerToken(token, stored) {
  if (typeof token !== 'string' || !token || typeof stored !== 'string') return false;
  if (stored.startsWith(PREFIX)) {
    const a = Buffer.from(hashOwnerToken(token));
    const b = Buffer.from(stored);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }
  if (stored.startsWith('$2')) {
    try { return await bcrypt.compare(token, stored); } catch { return false; }
  }
  return false;
}
