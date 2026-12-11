import { randomInt } from 'node:crypto';

// A password an admin reads aloud and an owner types on a phone. Pronounceable
// CVCV chunks instead of a word list: no data file, no obscure words.
// Ambiguous letters (c, l, q, x, y) are left out.
const CONSONANTS = 'bdfghjkmnprstvwz';
const VOWELS = 'aeiou';
const CHUNKS = 3;

const pick = (s) => s[randomInt(s.length)];
const chunk = () => pick(CONSONANTS) + pick(VOWELS) + pick(CONSONANTS) + pick(VOWELS);

export const READABLE_PASSWORD_BITS =
  CHUNKS * Math.log2((CONSONANTS.length * VOWELS.length) ** 2) + Math.log2(100);

export function generateReadablePassword() {
  const parts = Array.from({ length: CHUNKS }, chunk);
  parts.push(String(randomInt(100)).padStart(2, '0'));
  return parts.join('-');
}
