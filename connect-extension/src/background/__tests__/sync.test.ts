import { test, expect } from 'vitest';
import { shouldSync } from '../sync';
import { MIN_SYNC_GAP_MS } from '../../shared/config';

test('shouldSync true when never synced', () => {
  expect(shouldSync({ lastSyncedAt: null, lastResult: null }, Date.now(), 'alarm')).toBe(true);
});

test('shouldSync false when synced less than MIN_SYNC_GAP_MS ago for an alarm trigger', () => {
  const now = Date.now();
  expect(shouldSync({ lastSyncedAt: now - 1000, lastResult: { ok: true } }, now, 'alarm')).toBe(false);
});

test('shouldSync true when last sync older than the gap', () => {
  const now = Date.now();
  expect(shouldSync({ lastSyncedAt: now - MIN_SYNC_GAP_MS - 1, lastResult: { ok: true } }, now, 'alarm')).toBe(true);
});

test('manual trigger always syncs regardless of gap', () => {
  const now = Date.now();
  expect(shouldSync({ lastSyncedAt: now - 1000, lastResult: { ok: true } }, now, 'manual')).toBe(true);
});
