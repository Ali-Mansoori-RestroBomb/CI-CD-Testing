import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { planMigration, CONVERTED_TO } from '../migrate-menu-service-types.js';

describe('planMigration', () => {
  test('converts a takeawayOnly row', () => {
    const plan = planMigration([{ _id: 'a', name: 'Sizzler', takeawayOnly: true }]);
    assert.deepEqual(plan.toConvert, [{ _id: 'a', name: 'Sizzler' }]);
    assert.equal(plan.skipped, 0);
  });

  test('leaves an ordinary row alone', () => {
    const plan = planMigration([{ _id: 'b', name: 'Pav Bhaji', takeawayOnly: false }]);
    assert.deepEqual(plan.toConvert, []);
  });

  test('skips a row that already has serviceTypes — so a second run is a no-op', () => {
    const plan = planMigration([
      { _id: 'c', name: 'Sizzler', takeawayOnly: true, serviceTypes: ['takeaway'] },
    ]);
    assert.deepEqual(plan.toConvert, []);
    assert.equal(plan.skipped, 1);
  });

  test('an empty serviceTypes array is not treated as already migrated', () => {
    // The API refuses to store an empty array, but a hand-edited document could
    // hold one. Converting it is right; skipping would leave it restricted to
    // nothing forever.
    const plan = planMigration([{ _id: 'd', name: 'Sizzler', takeawayOnly: true, serviceTypes: [] }]);
    assert.deepEqual(plan.toConvert, [{ _id: 'd', name: 'Sizzler' }]);
    assert.equal(plan.skipped, 0);
  });

  test('keeps delivery, so a packed dish does not silently leave delivery', () => {
    assert.deepEqual(CONVERTED_TO, ['takeaway', 'delivery']);
  });

  test('handles an empty input', () => {
    assert.deepEqual(planMigration([]), { toConvert: [], skipped: 0 });
  });
});
