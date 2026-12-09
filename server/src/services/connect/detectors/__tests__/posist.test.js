import { test, expect } from 'vitest';
import * as posist from '../posist.js';

test('high confidence on Posist-style headers', () => {
  const headers = ['bill_no', 'bill_date', 'tab_name', 'total_bill_amount', 'discount_amount'];
  expect(posist.detect(headers, [])).toBeGreaterThanOrEqual(0.5);
});

test('low confidence on TmBill-style headers', () => {
  const headers = ['tmbill_id', 'order_no', 'total_amt'];
  expect(posist.detect(headers, [])).toBeLessThan(0.5);
});
