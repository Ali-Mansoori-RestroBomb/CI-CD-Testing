/**
 * printableVariant — a SIZE the customer chose prints beside the dish; the
 * seating zone never does.
 *
 * La Tinns, 2026-11-13: every line on every bill and KOT read "(AC)". That is a
 * pricing zone derived from the table, not something anyone ordered, and their
 * menu had no AC pricing left at all.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { printableVariant } from './printer.service.js';

describe('printableVariant', () => {
  test('drops the AC zone label', () => {
    assert.equal(printableVariant({ variantKey: 'ac', variantLabel: 'AC' }), '');
  });

  test('drops the non-AC zone label', () => {
    assert.equal(printableVariant({ variantKey: 'non_ac', variantLabel: 'Non-AC' }), '');
  });

  test('keeps a real size', () => {
    assert.equal(printableVariant({ variantKey: 'large', variantLabel: 'Large' }), 'Large');
    assert.equal(printableVariant({ variantKey: 'half', variantLabel: 'Half' }), 'Half');
  });

  test('a size LABELLED AC still prints — the key decides, not the text', () => {
    assert.equal(printableVariant({ variantKey: 'large', variantLabel: 'AC' }), 'AC');
  });

  test('a line with no variant prints nothing extra', () => {
    assert.equal(printableVariant({ name: 'Chai' }), '');
    assert.equal(printableVariant(null), '');
  });

  test('zone keys are matched whatever their case', () => {
    assert.equal(printableVariant({ variantKey: 'AC', variantLabel: 'AC' }), '');
    assert.equal(printableVariant({ variantKey: 'Non_AC', variantLabel: 'Non-AC' }), '');
  });
});
