import { test, expect } from 'vitest';
import * as tmbill from '../tmbill.js';

test('high confidence on TmBill-style headers', () => {
  const headers = ['tmbill_id', 'order_no', 'outlet', 'total_amt', 'paid_mode'];
  expect(tmbill.detect(headers, [])).toBeGreaterThanOrEqual(0.5);
});

test('low confidence on Petpooja-style headers', () => {
  const headers = ['Restaurant ID', 'Bill No', 'Customer Phone', 'Bill Amount'];
  expect(tmbill.detect(headers, [])).toBeLessThan(0.5);
});
