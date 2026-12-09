import crypto from 'crypto';

/** Returns the 32-byte AES key derived from PAYMENT_ENCRYPTION_KEY (64 hex chars). */
export function getDynoTokenKey() {
  const hex = process.env.PAYMENT_ENCRYPTION_KEY;
  if (!hex || hex.length !== 64 || !/^[0-9a-fA-F]+$/.test(hex)) {
    throw new Error('PAYMENT_ENCRYPTION_KEY must be 64 hex chars (32 bytes)');
  }
  return Buffer.from(hex, 'hex');
}

/**
 * Generate a new opaque encrypted URL token + the per-restaurant revocation secret.
 * @param {object} opts { restaurantId: string }
 * @returns {{ token: string, sec: string }}
 *   - token: base64url(IV(12) || ciphertext || GCM_TAG(16))
 *   - sec:   32-char hex (16 bytes random) — caller stores on Restaurant for revocation match
 */
export function generateDynoToken({ restaurantId }) {
  const key = getDynoTokenKey();
  const sec = crypto.randomBytes(16).toString('hex');
  const claims = JSON.stringify({ rid: String(restaurantId), sec });
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([cipher.update(claims, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  const token = Buffer.concat([iv, ct, tag]).toString('base64url');
  return { token, sec };
}

/**
 * Decrypt + parse a URL token. Throws on tampering, wrong key, or malformed plaintext.
 * @returns {{ rid: string, sec: string }}
 */
export function decryptDynoToken(token) {
  const key = getDynoTokenKey();
  const buf = Buffer.from(token, 'base64url');
  if (buf.length < 12 + 16 + 1) throw new Error('token too short');
  const iv = buf.subarray(0, 12);
  const tag = buf.subarray(buf.length - 16);
  const ct = buf.subarray(12, buf.length - 16);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  const pt = Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
  const claims = JSON.parse(pt);
  if (typeof claims.rid !== 'string' || typeof claims.sec !== 'string') {
    throw new Error('invalid token claims');
  }
  return claims;
}
