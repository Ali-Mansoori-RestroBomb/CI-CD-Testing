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

// ─── Entity-type required fields ─────────────────────────────────────────────

test('validateMapping enforces REQUIRED fields for menu entity', () => {
  const result = validateMapping({ col_a: 'name' }, 'menu'); // missing external_item_id
  expect(result.ok).toBe(false);
  expect(result.missing).toContain('external_item_id');
});

test('validateMapping enforces REQUIRED fields for customers entity', () => {
  const result = validateMapping({}, 'customers'); // missing phone
  expect(result.ok).toBe(false);
  expect(result.missing).toContain('phone');
});

test('validateMapping enforces REQUIRED fields for inventory entity', () => {
  const result = validateMapping({ col_a: 'external_ref_id' }, 'inventory'); // missing timestamp
  expect(result.ok).toBe(false);
  expect(result.missing).toContain('timestamp');
});

test('validateMapping passes for menu when all required present', () => {
  const result = validateMapping({ c1: 'external_item_id', c2: 'name' }, 'menu');
  expect(result.ok).toBe(true);
  expect(result.missing).toEqual([]);
});

test('validateMapping({}, orders) → all required listed as missing', () => {
  const result = validateMapping({}, 'orders');
  expect(result.ok).toBe(false);
  expect(result.missing).toEqual(expect.arrayContaining(['order_id', 'placed_at', 'total']));
  expect(result.missing.length).toBe(3);
});

test('validateMapping with unknown_canonical values still checks required fields', () => {
  // 'a' maps to an unknown canonical — but order_id is still missing
  const result = validateMapping({ a: 'unknown_canonical' }, 'orders');
  expect(result.ok).toBe(false);
  expect(result.missing).toContain('order_id');
  expect(result.missing).toContain('total');
});

// ─── applyManualMapping edge cases ───────────────────────────────────────────

test('applyManualMapping with source column mapped to unknown canonical → dropped from output', () => {
  const rows = [{ col_a: 'PJ-1', col_b: '2026-05-01', col_c: '300', col_x: 'ignored' }];
  const mapping = { col_a: 'order_id', col_b: 'placed_at', col_c: 'total', col_x: 'unknown_canonical_field' };
  const out = applyManualMapping(rows, mapping, 'orders');
  expect(out[0].externalOrderId).toBe('PJ-1');
  // col_x maps to unknown_canonical_field — should NOT appear in output
  expect(out[0].unknown_canonical_field).toBeUndefined();
  // Only the known canonical keys should exist
  expect(Object.keys(out[0]).sort()).toEqual(['externalOrderId', 'placedAt', 'total'].sort());
});

test('applyManualMapping with undefined source column in row → output uses empty string or null', () => {
  const rows = [{ col_a: 'PJ-1' }]; // col_b is missing from row
  const mapping = { col_a: 'order_id', col_b: 'total', col_c: 'placed_at' };
  const out = applyManualMapping(rows, mapping, 'orders');
  // col_b is undefined → total should be 0 (parseFloat(undefined) || 0)
  expect(out[0].total).toBe(0);
  // col_c is undefined → placedAt should be null (falsy check)
  expect(out[0].placedAt).toBeNull();
});

test('applyManualMapping with unparseable date string → placedAt is Invalid Date or null', () => {
  const rows = [{ col_a: 'PJ-5', col_b: 'not-a-date', col_c: '500' }];
  const mapping = { col_a: 'order_id', col_b: 'placed_at', col_c: 'total' };
  const out = applyManualMapping(rows, mapping, 'orders');
  // new Date('not-a-date') produces Invalid Date; the code does v ? new Date(v) : null
  // Since 'not-a-date' is truthy, it tries new Date('not-a-date') = Invalid Date
  expect(out[0].placedAt).toBeInstanceOf(Date);
  expect(isNaN(out[0].placedAt?.getTime())).toBe(true);
});

test('applyManualMapping with non-numeric total → total becomes 0', () => {
  const rows = [{ col_a: 'PJ-6', col_b: '2026-05-01', col_c: 'N/A' }];
  const mapping = { col_a: 'order_id', col_b: 'placed_at', col_c: 'total' };
  const out = applyManualMapping(rows, mapping, 'orders');
  expect(out[0].total).toBe(0);
});
