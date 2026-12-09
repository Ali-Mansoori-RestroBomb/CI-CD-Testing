import { test, expect } from 'vitest';
import * as dotpe from '../dotpe.js';

test('high confidence on DotPe-style headers', () => {
  const headers = ['dotpe_order_ref', 'order_value', 'phone_no', 'delivery_address'];
  expect(dotpe.detect(headers, [])).toBeGreaterThanOrEqual(0.5);
});

test('low confidence on Petpooja-style headers', () => {
  const headers = ['Restaurant ID', 'Bill No', 'Customer Phone', 'Bill Amount'];
  expect(dotpe.detect(headers, [])).toBeLessThan(0.5);
});
