import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// A guard, not a behaviour test: forEachBranch needs a live Mongo to exercise,
// but the field list is a string in one place and the failure it causes is
// silent — every branch reads as "not enabled" and the screen looks fine.
test('forEachBranch loads the fields chain features read off a branch', () => {
  const src = readFileSync(new URL('./groupFanout.js', import.meta.url), 'utf8');
  const select = src.match(/\.select\('([^']+)'\)/)?.[1] || '';
  for (const field of ['name', 'city', 'settings', 'gstin', 'flags']) {
    assert.ok(select.split(/\s+/).includes(field), `forEachBranch no longer loads "${field}"`);
  }
});
