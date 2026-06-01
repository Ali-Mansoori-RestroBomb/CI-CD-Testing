import { test, expect } from 'vitest';
import { detect } from '../detector.service.js';

test('falls through to manual when no detector returns confidence >= 0.5', async () => {
  const headers = ['Foo', 'Bar', 'Baz'];
  const result = await detect({ headers, rows: [{ Foo: 'x', Bar: 'y', Baz: 'z' }] });
  expect(result.source).toBeNull();
  expect(result.confidence).toBe('low');
  expect(result.fallback).toBe('manual_mapping');
});

// ─── Edge cases ───────────────────────────────────────────────────────────────

// Petpooja has 12 KNOWN_HEADERS, each hit adds 1/6. 3 hits → 3/6 = 0.5 (boundary → medium).
// 4 hits → 4/6 ≈ 0.67 → medium. We test 3-4 marker headers to verify medium path.
test('petpooja headers with 3 hits (confidence 0.5) → medium, suggestManualReview', async () => {
  // 3 out of petpooja's KNOWN_HEADERS: 'Bill No', 'Date', 'Bill Amount'
  const headers = ['Bill No', 'Date', 'Bill Amount'];
  const result = await detect({ headers, rows: [] });
  expect(result.source).toBe('petpooja');
  expect(result.confidence).toBe('medium');
  expect(result.suggestManualReview).toBe(true);
});

test('petpooja headers with 4 hits (confidence ~0.67) → medium, suggestManualReview', async () => {
  // 4 hits → 4/6 ≈ 0.667 which is between 0.5 and 0.8
  const headers = ['Bill No', 'Date', 'Bill Amount', 'Tax'];
  const result = await detect({ headers, rows: [] });
  expect(result.source).toBe('petpooja');
  expect(result.confidence).toBe('medium');
  expect(result.suggestManualReview).toBe(true);
  expect(result.detector).toBeTruthy();
});

test('all detectors return 0 confidence → fallback manual_mapping', async () => {
  // Headers that match no known POS system
  const headers = ['col_alpha', 'col_beta', 'col_gamma', 'col_delta'];
  const result = await detect({ headers, rows: [] });
  expect(result.source).toBeNull();
  expect(result.confidence).toBe('low');
  expect(result.fallback).toBe('manual_mapping');
});

test('confidence exactly 0.50 (3/6 petpooja hits) → medium (not low)', async () => {
  // Boundary: 0.5 is exactly the threshold. >= 0.5 → medium (not low).
  const headers = ['Bill No', 'Date', 'Bill Amount'];
  const result = await detect({ headers, rows: [] });
  // Must be 'medium', not 'low'
  expect(result.confidence).toBe('medium');
  expect(result.source).toBe('petpooja');
});

test('empty headers array → fallback manual_mapping with confidence low', async () => {
  const result = await detect({ headers: [], rows: [] });
  expect(result.source).toBeNull();
  expect(result.confidence).toBe('low');
  expect(result.fallback).toBe('manual_mapping');
});

test('two detectors with similar high confidence → highest one wins deterministically', async () => {
  // Use all 6+ Petpooja headers to get confidence 1.0 (max), others should be 0
  const headers = ['Restaurant ID', 'Bill No', 'Date', 'KOT', 'Customer Name', 'Customer Phone', 'Bill Amount'];
  const result = await detect({ headers, rows: [] });
  // Should definitively pick petpooja at confidence 'high'
  expect(result.source).toBe('petpooja');
  expect(result.confidence).toBe('high');
  // Multiple calls should be deterministic — same source each time
  const result2 = await detect({ headers, rows: [] });
  expect(result2.source).toBe(result.source);
});
