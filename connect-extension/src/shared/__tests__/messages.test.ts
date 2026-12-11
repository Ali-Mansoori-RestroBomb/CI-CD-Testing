import { test, expect } from 'vitest';
import { MSG, isMessage } from '../messages';

test('MSG constants are stable strings', () => {
  expect(MSG.EXPORT_CAPTURED).toBe('connect.export.captured');
  expect(MSG.SYNC_NOW).toBe('connect.sync.now');
  expect(MSG.STATUS_REQUEST).toBe('connect.status.request');
});

test('isMessage type-guards a known message', () => {
  expect(isMessage({ type: MSG.SYNC_NOW })).toBe(true);
  expect(isMessage({ type: 'random' })).toBe(false);
  expect(isMessage(null)).toBe(false);
  expect(isMessage({})).toBe(false);
});
