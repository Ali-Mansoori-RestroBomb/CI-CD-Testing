import { test, expect } from 'vitest';
import { detect } from '../detector.service.js';

test('falls through to manual when no detector returns confidence >= 0.5', async () => {
  const headers = ['Foo', 'Bar', 'Baz'];
  const result = await detect({ headers, rows: [{ Foo: 'x', Bar: 'y', Baz: 'z' }] });
  expect(result.source).toBeNull();
  expect(result.confidence).toBe('low');
  expect(result.fallback).toBe('manual_mapping');
});
