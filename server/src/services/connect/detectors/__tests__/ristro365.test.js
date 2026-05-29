import { test, expect } from 'vitest';
import * as ristro365 from '../ristro365.js';

test('high confidence on Ristro365-style headers', () => {
  const headers = ['r3_bill_no', 'r3_outlet', 'r3_customer_mobile'];
  expect(ristro365.detect(headers, [])).toBeGreaterThanOrEqual(0.5);
});

test('low confidence on DotPe-style headers', () => {
  const headers = ['dotpe_order_ref', 'order_value', 'phone_no'];
  expect(ristro365.detect(headers, [])).toBeLessThan(0.5);
});
