import { test } from 'node:test';
import assert from 'node:assert/strict';
import { legalDate } from './legal.js';
import { POLICIES } from './index.js';

test('a real YYYY-MM-DD date passes', () => {
  assert.deepEqual(legalDate({ updated: '2026-08-16' }), []);
});

test('anything else is refused at updated', () => {
  for (const bad of ['', '16/08/2026', '2026-8-16', '2026-02-30', 'soon', undefined]) {
    const [e] = legalDate({ updated: bad });
    assert.equal(e?.rule, 'legal_date', `${JSON.stringify(bad)} should be refused`);
    assert.equal(e.path, 'updated');
  }
});

test('the legal pages run the date rule', () => {
  assert.ok(POLICIES.legal.includes(legalDate));
});
