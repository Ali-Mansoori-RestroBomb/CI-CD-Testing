import { test } from 'node:test';
import assert from 'node:assert/strict';
import { autoPresetCharges, slabAmount } from './presetCharges.js';

// Benne Podi's packaging card (2026-10-08): 1–100 → 10, 101–150 → 15, … 901–2000 → 100.
const BENNE = [
  { upTo: 100, amount: 10 }, { upTo: 150, amount: 15 }, { upTo: 200, amount: 20 }, { upTo: 300, amount: 30 },
  { upTo: 400, amount: 40 }, { upTo: 500, amount: 50 }, { upTo: 600, amount: 60 }, { upTo: 700, amount: 70 },
  { upTo: 800, amount: 80 }, { upTo: 900, amount: 90 }, { upTo: 2000, amount: 100 },
];

test('slab: the first slab the subtotal fits under, boundaries inclusive', () => {
  assert.equal(slabAmount(BENNE, 1), 10);
  assert.equal(slabAmount(BENNE, 100), 10);
  assert.equal(slabAmount(BENNE, 101), 15);
  assert.equal(slabAmount(BENNE, 150), 15);
  assert.equal(slabAmount(BENNE, 150.5), 20);
  assert.equal(slabAmount(BENNE, 901), 100);
  assert.equal(slabAmount(BENNE, 2000), 100);
});

test('slab: above the last slab keeps the last amount; nothing to pack pays nothing', () => {
  assert.equal(slabAmount(BENNE, 2500), 100);
  assert.equal(slabAmount(BENNE, 0), 0);
  assert.equal(slabAmount([], 500), 0);
});

test('slab: order of the slabs as stored does not matter', () => {
  assert.equal(slabAmount([...BENNE].reverse(), 120), 15);
});

test('autoPresetCharges: slab presets by order type, flat and percent unchanged', () => {
  const charges = [
    { name: 'Packaging', type: 'slab', value: 0, slabs: BENNE, autoApplyTo: 'takeaway', enabled: true },
    { name: 'Packaging', type: 'slab', value: 0, slabs: BENNE, autoApplyTo: 'delivery', enabled: true },
    { name: 'Cup', type: 'flat', value: 5, autoApplyTo: 'all', enabled: true },
    { name: 'Tip', type: 'percent', value: 10, autoApplyTo: 'dine_in', enabled: true },
  ];
  assert.deepEqual(autoPresetCharges(charges, 'takeaway', 340), [
    { name: 'Packaging', amount: 40, source: 'preset' }, { name: 'Cup', amount: 5, source: 'preset' },
  ]);
  assert.deepEqual(autoPresetCharges(charges, 'delivery', 90).map((c) => c.amount), [10, 5]);
  assert.deepEqual(autoPresetCharges(charges, 'dine_in', 340).map((c) => [c.name, c.amount]), [['Cup', 5], ['Tip', 34]]);
});
