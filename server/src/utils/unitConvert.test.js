import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { toBaseQuantity, subUnitFor, entryUnitOptions } from './unitConvert.js';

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
