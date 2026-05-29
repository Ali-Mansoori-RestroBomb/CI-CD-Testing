import { test, expect } from 'vitest';
import { applyManualMapping, validateMapping } from '../manualMapping.service.js';

test('applyManualMapping maps owner-chosen columns to canonical fields', () => {
  const rows = [{ a: 'PJ-1', b: '2026-05-01', c: '350' }];
  const mapping = { a: 'order_id', b: 'placed_at', c: 'total' };
  const out = applyManualMapping(rows, mapping, 'orders');
  expect(out[0]).toMatchObject({ externalOrderId: 'PJ-1', total: 350 });
  expect(out[0].placedAt).toBeInstanceOf(Date);
});

test('validateMapping rejects missing required orders columns', () => {
  const result = validateMapping({ a: 'placed_at' }, 'orders');
  expect(result.ok).toBe(false);
  expect(result.missing).toEqual(expect.arrayContaining(['order_id', 'total']));
});

test('validateMapping passes when all required present', () => {
  const result = validateMapping({ a: 'order_id', b: 'placed_at', c: 'total' }, 'orders');
  expect(result.ok).toBe(true);
  expect(result.missing).toEqual([]);
});
