import test from 'node:test';
import assert from 'node:assert/strict';
import { summariseCompliance } from './groupOperations.controller.js';

const healthy = (name, rate, owed) => ({
  restaurantId: name.toLowerCase(), name,
  value: { report: { totals: { owed, done: Math.round((rate / 100) * owed), rate, neverFired: 0 } } },
});

test('every branch survives, and the two that cannot be scored are marked, not dropped', () => {
  const out = summariseCompliance([
    healthy('Bhayandar', 90, 20),
    { restaurantId: 'b', name: 'Mira Road', error: 'connection reset' },
    { restaurantId: 'c', name: 'Kandivali', value: { notEnabled: true } },
    healthy('Borivali', 50, 8),
  ]);
  // 4 branches, 2 scoreable, 1 error, 1 not-enabled — four different numbers.
  assert.equal(out.branches.length, 4);
  assert.equal(out.scoredCount, 2);
  assert.equal(out.branches.find((b) => b.name === 'Mira Road').error, 'connection reset');
  assert.equal(out.branches.find((b) => b.name === 'Mira Road').totals, null);
  assert.equal(out.branches.find((b) => b.name === 'Kandivali').notEnabled, true);
  assert.equal(out.branches.find((b) => b.name === 'Kandivali').totals, null);
});

test('the chain average is over the scoreable branches only', () => {
  // (90 + 50) / 2 = 70. Folding in the error and not-enabled branches as 0
  // would give 35 and make the whole screen a lie.
  const out = summariseCompliance([
    healthy('Bhayandar', 90, 20),
    { restaurantId: 'b', name: 'Mira Road', error: 'connection reset' },
    { restaurantId: 'c', name: 'Kandivali', value: { notEnabled: true } },
    healthy('Borivali', 50, 8),
  ]);
  assert.equal(out.chainRate, 70);
});

test('branches rank worst first — the screen is opened to find the problem', () => {
  const out = summariseCompliance([
    healthy('Bhayandar', 90, 20),
    healthy('Borivali', 50, 8),
    healthy('Kandivali', 70, 12),
  ]);
  assert.deepEqual(out.branches.map((b) => b.name), ['Borivali', 'Kandivali', 'Bhayandar']);
});

test('unscoreable branches sort last, so they never look like the worst performer', () => {
  const out = summariseCompliance([
    { restaurantId: 'c', name: 'Kandivali', value: { notEnabled: true } },
    healthy('Borivali', 50, 8),
  ]);
  assert.deepEqual(out.branches.map((b) => b.name), ['Borivali', 'Kandivali']);
});

test('a chain where nothing is scoreable reports null, not 0', () => {
  const out = summariseCompliance([
    { restaurantId: 'c', name: 'Kandivali', value: { notEnabled: true } },
  ]);
  assert.equal(out.chainRate, null);
  assert.equal(out.scoredCount, 0);
});

test('a branch whose range had no work is scoreable but unrated', () => {
  // rate null means "nothing was due", which must not drag the average down
  // and must not be mistaken for 0%.
  const out = summariseCompliance([
    healthy('Bhayandar', 80, 10),
    { restaurantId: 'z', name: 'Quiet', value: { report: { totals: { owed: 0, done: 0, rate: null, neverFired: 3 } } } },
  ]);
  assert.equal(out.chainRate, 80, 'the unrated branch does not move the average');
  assert.equal(out.branches.find((b) => b.name === 'Quiet').totals.neverFired, 3);
});
