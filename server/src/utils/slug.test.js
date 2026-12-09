import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { validateSlug, RESERVED_SLUGS } from './slug.js';

describe('validateSlug', () => {
  test('normalizes spaces, case and punctuation', () => {
    assert.deepEqual(validateSlug('The Corner Café!'), { ok: true, slug: 'the-corner-caf' });
    assert.deepEqual(validateSlug('  My  Kitchen  '), { ok: true, slug: 'my-kitchen' });
    assert.deepEqual(validateSlug('UPPER-case'), { ok: true, slug: 'upper-case' });
  });

  test('collapses and trims hyphens', () => {
    assert.deepEqual(validateSlug('a---b'), { ok: true, slug: 'a-b' });
    assert.deepEqual(validateSlug('-lead-trail-'), { ok: true, slug: 'lead-trail' });
  });

  test('rejects empty / too short', () => {
    assert.equal(validateSlug('').ok, false);
    assert.equal(validateSlug('!!!').ok, false);
    assert.equal(validateSlug('ab').ok, false);
  });

  test('rejects too long (>40)', () => {
    assert.equal(validateSlug('a'.repeat(41)).ok, false);
    assert.equal(validateSlug('a'.repeat(40)).ok, true);
  });

  test('rejects reserved subdomains', () => {
    for (const r of ['app', 'api', 'www', 'admin', 'order', 'finder', 'restrobomb']) {
      const res = validateSlug(r);
      assert.equal(res.ok, false, `"${r}" must be reserved`);
    }
    assert.ok(RESERVED_SLUGS.has('app'));
  });

  // cms.restrobomb.com (website CMS) and preview.restrobomb.com (draft site)
  // have their own nginx server blocks; an exact server_name beats the
  // tenant wildcard, so a restaurant holding either slug would lose its
  // ordering subdomain to them.
  test('rejects the website CMS and preview hostnames', () => {
    for (const r of ['cms', 'preview']) {
      assert.equal(validateSlug(r).ok, false, `"${r}" must be reserved`);
    }
  });

  test('accepts a normal slug', () => {
    assert.deepEqual(validateSlug('sip-and-kush'), { ok: true, slug: 'sip-and-kush' });
  });
});
