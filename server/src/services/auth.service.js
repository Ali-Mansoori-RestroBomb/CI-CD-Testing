import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';

const SALT_ROUNDS = 10;

/**
 * Asserts that a JWT secret meets the minimum length requirement (32 chars).
 * Called at sign/verify time — NOT at module load — so tests that don't set
 * JWT_SECRET can still import this module without it throwing.
 *
 * @param {string|undefined} secret
 * @throws {Error} if secret is missing or shorter than 32 characters
 */
export function assertSecretStrength(secret) {
  if (!secret || String(secret).length < 32) {
    throw new Error('JWT_SECRET must be at least 32 characters');
  }
}

/**
 * Default JWT expiry. Overridable via JWT_EXPIRES_IN env var.
 * Shortened from the previous hardcoded '7d' to '24h' to reduce exposure
 * on token compromise.
 */
export const DEFAULT_JWT_EXPIRY = process.env.JWT_EXPIRES_IN || '24h';

/** "24h" / "30m" / "7d" → milliseconds. Falls back to 24h on anything unparseable. */
export function expiryToMs(expiry) {
  const m = /^(\d+)\s*([smhd])$/.exec(String(expiry ?? '').trim());
  if (!m) return 24 * 60 * 60 * 1000;
  return Number(m[1]) * { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 }[m[2]];
}

/**
 * The auth cookie's lifetime, tied to the token's.
 *
 * These were set independently — a 7-day cookie carrying a 24-hour token — so
 * for six days the browser kept sending credentials that were already dead,
 * and the user met a hard 401 instead of a clean bounce to the login screen.
 */
export const DEFAULT_JWT_EXPIRY_MS = expiryToMs(DEFAULT_JWT_EXPIRY);

/** Safe charset for generated passwords (no 0/O, 1/l). Length 12-16. */
const PASSWORD_CHARS = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789!@#';

/** Generate a numeric OTP string (e.g. 6 digits) for email password reset. */
export function generateOtp(length = 6) {
  let result = '';
  for (let i = 0; i < length; i++) {
    result += String(crypto.randomInt(0, 10));
  }
  return result;
}

export function generateSecurePassword(length = 14) {
  const bytes = crypto.randomBytes(length);
  let result = '';
  for (let i = 0; i < length; i++) {
    result += PASSWORD_CHARS[bytes[i] % PASSWORD_CHARS.length];
  }
  return result;
}

export async function hashPassword(plain) {
  return bcrypt.hash(plain, SALT_ROUNDS);
}

export async function comparePassword(plain, hash) {
  return bcrypt.compare(plain, hash);
}

export function signToken(payload, expiresIn = DEFAULT_JWT_EXPIRY) {
  const secret = process.env.JWT_SECRET;
  assertSecretStrength(secret);
  return jwt.sign(payload, secret, {
    algorithm: 'HS256',
    expiresIn: expiresIn || DEFAULT_JWT_EXPIRY,
  });
}

export function verifyToken(token) {
  const secret = process.env.JWT_SECRET;
  assertSecretStrength(secret);
  return jwt.verify(token, secret, { algorithms: ['HS256'] });
}
