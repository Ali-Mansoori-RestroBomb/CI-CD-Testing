import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { toBaseQuantity, subUnitFor, entryUnitOptions, canConvertUnit, sameUnit } from './unitConvert.js';

test('g → kg conversion', () => {
  assert.equal(toBaseQuantity(22, 'g', 'kg'), 0.022);
});

test('ml → litre conversion', () => {
  assert.equal(toBaseQuantity(500, 'ml', 'litre'), 0.5);
});

test('piece → piece (no conversion)', () => {
  assert.equal(toBaseQuantity(6, 'piece', 'piece'), 6);
});

test('same unit (kg → kg) returns quantity as-is', () => {
  assert.equal(toBaseQuantity(2, 'kg', 'kg'), 2);
});

test('empty entry unit → factor 1', () => {
  assert.equal(toBaseQuantity(2, '', 'kg'), 2);
});

test('unknown entry unit → factor 1, no throw', () => {
  assert.doesNotThrow(() => {
    const result = toBaseQuantity(2, 'scoop', 'kg');
    assert.equal(result, 2);
  });
});

test('subUnitFor kg → g', () => {
  assert.equal(subUnitFor('kg'), 'g');
});

test('subUnitFor litre → ml', () => {
  assert.equal(subUnitFor('litre'), 'ml');
});

test('entryUnitOptions kg → [g, kg]', () => {
  assert.deepEqual(entryUnitOptions('kg'), ['g', 'kg']);
});

test('parity: server and client unitConvert.js are byte-identical', () => {
  const __filename = fileURLToPath(import.meta.url);
  const __dirname = dirname(__filename);
  const serverSrc = readFileSync(resolve(__dirname, 'unitConvert.js'), 'utf8');
  const clientSrc = readFileSync(
    resolve(__dirname, '../../../client/src/utils/unitConvert.js'),
    'utf8'
  );
  assert.equal(serverSrc, clientSrc, 'server and client unitConvert.js must be byte-identical');
});

// canConvertUnit must say yes exactly where toBaseQuantity is right, and no where
// it falls through to factor 1 — the save-time guard for recipe lines.
test('canConvertUnit: family units on a family base are accepted', () => {
  for (const [en, base] of [['g', 'kg'], ['kg', 'kg'], ['gram', 'kg'], ['ml', 'litre'], ['l', 'litre'], ['litre', 'ltr'], ['pcs', 'piece'], ['piece', 'nos'], ['', 'kg']]) {
    assert.equal(canConvertUnit(en, base), true, `${en} on ${base}`);
  }
});

test('canConvertUnit: cross-family and unknown units are refused', () => {
  for (const [en, base] of [['g', 'piece'], ['ml', 'kg'], ['kg', 'litre'], ['dozen', 'piece'], ['cup', 'kg']]) {
    assert.equal(canConvertUnit(en, base), false, `${en} on ${base}`);
  }
});

test('canConvertUnit: a family-less stock unit only accepts itself or a same-factor synonym', () => {
  assert.equal(canConvertUnit('g', 'g'), true);
  assert.equal(canConvertUnit('gram', 'g'), true);
  assert.equal(canConvertUnit('G', 'g'), true);
  assert.equal(canConvertUnit('dozen', 'Dozen'), true);
  // the silent miscounts this guard exists for
  assert.equal(canConvertUnit('kg', 'g'), false);
  assert.equal(canConvertUnit('litre', 'ml'), false);
  assert.equal(canConvertUnit('g', 'ml'), false);
  assert.equal(canConvertUnit('piece', 'dozen'), false);
});

test('canConvertUnit agrees with toBaseQuantity on every accepted pair', () => {
  // accepted ⇒ toBaseQuantity gives the physically right number
  assert.equal(toBaseQuantity(500, 'gram', 'g'), 500);
  assert.equal(toBaseQuantity(2, 'G', 'g'), 2);
  // refused ⇒ toBaseQuantity is wrong (factor 1), which is why it is refused
  assert.equal(toBaseQuantity(1, 'kg', 'g'), 1);
});

test('prototype keys are not units', () => {
  for (const en of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) {
    assert.equal(canConvertUnit(en, 'kg'), false, en);
    assert.equal(Number.isFinite(toBaseQuantity(2, en, 'kg')), true, en);
  }
});

test('sameUnit: spelling changes only', () => {
  assert.equal(sameUnit('kg', 'Kgs'), true);
  assert.equal(sameUnit('g', 'gram'), true);
  assert.equal(sameUnit('dozen', 'Dozen'), true);
  assert.equal(sameUnit('kg', 'g'), false);
  assert.equal(sameUnit('g', 'kg'), false);
  assert.equal(sameUnit('kg', 'piece'), false);
  assert.equal(sameUnit('litre', 'ml'), false);
});
