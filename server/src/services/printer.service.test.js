import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bufDoubleHeight, bufInverse } from './printer.service.js';

test('bufDoubleHeight(true) emits ESC ! 0x10', () => {
  assert.deepEqual([...bufDoubleHeight(true)], [0x1B, 0x21, 0x10]);
});

test('bufDoubleHeight(false) emits ESC ! 0x00', () => {
  assert.deepEqual([...bufDoubleHeight(false)], [0x1B, 0x21, 0x00]);
});

test('bufInverse(true) emits GS B 0x01', () => {
  assert.deepEqual([...bufInverse(true)], [0x1D, 0x42, 0x01]);
});

test('bufInverse(false) emits GS B 0x00', () => {
  assert.deepEqual([...bufInverse(false)], [0x1D, 0x42, 0x00]);
});
