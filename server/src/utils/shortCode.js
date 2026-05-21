import { randomInt } from 'crypto';

/** Crockford-style base32 minus visually-ambiguous chars (0/O/1/I/L). */
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

/** Generate a fresh 6-character short code. ~1 billion combinations × 10-min TTL = effectively unguessable. */
export function generateShortCode() {
  let out = '';
  for (let i = 0; i < 6; i++) out += ALPHABET[randomInt(0, ALPHABET.length)];
  return out;
}

/** Add a hyphen after the 3rd character for display: 'F2K9XQ' → 'F2K-9XQ'. */
export function formatShortCode(code) {
  return code.length === 6 ? code.slice(0, 3) + '-' + code.slice(3) : code;
}

/** Strip hyphens + uppercase. Accepts 'f2k-9xq' → 'F2K9XQ'. */
export function normalizeShortCode(raw) {
  return String(raw || '').replace(/[-\s]/g, '').toUpperCase();
}
