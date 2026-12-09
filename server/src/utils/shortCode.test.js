import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

describe('shortCode', () => {
  let generateShortCode, formatShortCode, normalizeShortCode;

  test('imports', async () => {
    ({ generateShortCode, formatShortCode, normalizeShortCode } = await import('./shortCode.js'));
    assert.ok(generateShortCode);
  });

  test('generateShortCode returns 6 chars from Crockford alphabet', () => {
    // Match the source's alphabet exactly (no 0/O/1/I/L — see JSDoc on shortCode.js).
    const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
    const code = generateShortCode();
    assert.equal(code.length, 6);
    for (const ch of code) assert.ok(ALPHABET.includes(ch), `${ch} not in alphabet`);
  });

  test('no ambiguous characters (0/O/1/I/L)', () => {
    for (let i = 0; i < 200; i++) {
      const code = generateShortCode();
      assert.ok(!/[01ILO]/.test(code), `code ${code} contains ambiguous char`);
    }
  });

  test('formatShortCode adds hyphen at position 3', () => {
    assert.equal(formatShortCode('F2K9XQ'), 'F2K-9XQ');
  });

  test('normalizeShortCode strips hyphen + uppercases', () => {
    assert.equal(normalizeShortCode('f2k-9xq'), 'F2K9XQ');
    assert.equal(normalizeShortCode('F2K9XQ'), 'F2K9XQ');
  });
});
