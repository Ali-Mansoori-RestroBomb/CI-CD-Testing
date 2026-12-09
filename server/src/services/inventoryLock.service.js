import crypto from 'crypto';

/**
 * Password gate on inventory edits (#5, Radhe Dessert).
 *
 * Staff prove themselves once and get a short-lived grant, rather than retyping a
 * password for every line of a stock-take. The grant is an HMAC over
 * (restaurant, user, expiry) signed with JWT_SECRET — stateless, so it needs no
 * store and cannot be replayed against a different restaurant or user.
 *
 * The gate is enforced in middleware on the mutation routes. The client prompt is
 * only UX: a client-side check would be bypassed by calling the API directly, and
 * this feature exists precisely because someone might.
 */

const PURPOSE = 'inventory-unlock';

function secret() {
  const s = process.env.JWT_SECRET;
  if (!s) throw new Error('JWT_SECRET is required to issue inventory unlock grants');
  return s;
}

function sign(payload) {
  return crypto.createHmac('sha256', secret()).update(payload).digest('base64url');
}

/**
 * Issue a grant.
 * @returns {{ token: string, expiresAt: Date }}
 */
export function issueUnlockGrant({ restaurantId, userId, ttlMinutes = 15 }) {
  const ttl = Math.min(240, Math.max(1, Number(ttlMinutes) || 15));
  const exp = Date.now() + ttl * 60_000;
  const body = `${PURPOSE}:${restaurantId}:${userId}:${exp}`;
  return { token: `${Buffer.from(body).toString('base64url')}.${sign(body)}`, expiresAt: new Date(exp) };
}

/**
 * Verify a grant against the CURRENT restaurant and user.
 *
 * Binding to both means a grant issued for one outlet or one staff member cannot
 * be reused elsewhere — the failure mode a shared-terminal feature has to survive.
 */
export function verifyUnlockGrant(token, { restaurantId, userId }) {
  if (typeof token !== 'string' || !token.includes('.')) return false;
  const [b64, sig] = token.split('.');
  let body;
  try {
    body = Buffer.from(b64, 'base64url').toString();
  } catch {
    return false;
  }

  const expected = sign(body);
  // Constant-time compare — a length check first because timingSafeEqual throws
  // on mismatched lengths, which would itself leak information.
  const a = Buffer.from(sig || '');
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;

  const [purpose, rid, uid, exp] = body.split(':');
  if (purpose !== PURPOSE) return false;
  if (String(rid) !== String(restaurantId)) return false;
  if (String(uid) !== String(userId)) return false;
  return Number(exp) > Date.now();
}

/** Whether this restaurant gates inventory edits at all. */
export function isInventoryLocked(restaurant) {
  return restaurant?.settings?.inventoryLock?.enabled === true;
}
