// Wave 1 (Plan 3): each page's copy gathered into the shape of its schema.
// lib/schemaData.test.js proves each fits its schema and meets policy; these
// prove each one gathers today's copy rather than something else.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { CODE_CONTENT } from './codeContent.js';
import { PRIVACY, TERMS, LEGAL_UPDATED } from '../data/legal.js';

describe('/privacy and /terms', () => {
  test('carry every section of today\'s policy, dated as today', () => {
    for (const [route, source] of [['/privacy', PRIVACY], ['/terms', TERMS]]) {
      const page = CODE_CONTENT[route];
      assert.ok(page, `${route} has no code content`);
      assert.equal(page.slug, source.slug);
      assert.equal(page.title, source.title);
      assert.equal(page.intro, source.intro);
      assert.equal(page.updated, LEGAL_UPDATED);
      assert.deepEqual(page.sections, source.sections.map((s) => ({ h: s.h, p: s.p })));
    }
  });
});
