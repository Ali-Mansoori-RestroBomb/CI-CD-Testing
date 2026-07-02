import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { normalizePhone, isValidPhone, isValidCustomerName } from './phone.js';

describe('isValidPhone', () => {
  it('accepts a 10-digit mobile starting 6-9', () => {
    for (const p of ['9876543210', '6000000000', '7123456789', '8888888888']) {
      assert.equal(isValidPhone(p), true, p);
    }
  });
  it('tolerates +91 / 91 / leading 0 / spaces / dashes', () => {
    assert.equal(isValidPhone('+91 98765 43210'), true);
    assert.equal(isValidPhone('91-9876543210'), true);
    assert.equal(isValidPhone('098765 43210'), true);
  });
  it('rejects wrong length, wrong start digit, and junk', () => {
    for (const p of ['12345', '1234567890', '0000000000', '5999999999', '98765432101', 'abcdefghij', '', null, undefined]) {
      assert.equal(isValidPhone(p), false, JSON.stringify(p));
    }
  });
  it('normalizePhone strips to the bare 10 digits', () => {
    assert.equal(normalizePhone('+91 98765-43210'), '9876543210');
    assert.equal(normalizePhone('09876543210'), '9876543210');
  });
});

describe('isValidCustomerName', () => {
  it('accepts real names (incl. Indic scripts)', () => {
    for (const n of ['Ravi', 'A B', 'Ravi Kumar', 'सोहम']) assert.equal(isValidCustomerName(n), true, n);
  });
  it('rejects too short, all-digits, and empty', () => {
    for (const n of ['', 'x', '1234', '  ', '99', null]) assert.equal(isValidCustomerName(n), false, JSON.stringify(n));
  });
});
