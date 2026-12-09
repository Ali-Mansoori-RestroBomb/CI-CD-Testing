import { test } from 'node:test';
import assert from 'node:assert/strict';
import Lead from './Lead.js';

test('accepts website_v3 source with sourcePage and currentSoftware', () => {
  const lead = new Lead({
    name: 'Test Owner',
    phone: '9876543210',
    segment: 'cafe',
    source: 'website_v3',
    sourcePage: 'for_cafes',
    currentSoftware: 'petpooja',
  });
  const err = lead.validateSync();
  assert.equal(err, undefined);
  assert.equal(lead.sourcePage, 'for_cafes');
  assert.equal(lead.currentSoftware, 'petpooja');
});

test('rejects unknown source values', () => {
  const lead = new Lead({ name: 'X', source: 'not_a_source' });
  const err = lead.validateSync();
  assert.ok(err?.errors?.source);
});
