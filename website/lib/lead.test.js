import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { LEAD_SOURCE, LEAD_SOURCES, isValidIndianPhone, waLink } from './lead.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * The demo form is the only thing on this site that makes money, and it was
 * failing silently on every submission: it tagged leads `website_v3`, the
 * server's Lead schema validates `source` as an enum that does not contain it,
 * Mongoose threw, the POST 500'd and the lead was lost. Verified against a
 * running server, not reasoned about.
 */
test('the lead source is one the server will accept', () => {
  assert.ok(
    LEAD_SOURCES.includes(LEAD_SOURCE),
    `source "${LEAD_SOURCE}" is not in the server's enum — every submission would 500 and the lead would be lost`,
  );
});

test('nothing sends a source the server does not know', () => {
  const src = readFileSync(join(root, 'lib', 'lead.js'), 'utf8');
  for (const [, value] of src.matchAll(/source:\s*'([a-z0-9_]+)'/g)) {
    assert.ok(LEAD_SOURCES.includes(value), `"${value}" is not a valid Lead.source`);
  }
});

// The visitor should never read a Mongoose validation error.
test('server error text is not shown to the visitor', () => {
  const src = readFileSync(join(root, 'lib', 'lead.js'), 'utf8');
  assert.doesNotMatch(
    src,
    /msg\s*=\s*\(await res\.json\(\)\)\.error/,
    'the raw server error is being surfaced to the visitor again',
  );
});

test('Indian mobile validation accepts real numbers and rejects the rest', () => {
  for (const ok of ['9820011122', '98200 11122', '+919820011122', '919820011122']) {
    assert.equal(isValidIndianPhone(ok), true, `${ok} should be valid`);
  }
  for (const bad of ['', '12345', '5820011122', '98200111220', 'abcdefghij']) {
    assert.equal(isValidIndianPhone(bad), false, `${bad} should be rejected`);
  }
});

test('waLink stays null while no WhatsApp number is configured', () => {
  // Not a bug in waLink — data/site.js ships `whatsapp.number: ''`, which
  // hides every WhatsApp CTA on the site by design until a number is set.
  assert.equal(waLink('', 'hi'), null);
  assert.equal(waLink('919820011122', 'hi'), 'https://wa.me/919820011122?text=hi');
});
