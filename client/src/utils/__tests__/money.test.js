import { describe, it, expect } from 'vitest';
import { money, sumMoney } from '../money.js';

describe('money', () => {
  it('reproduces the Benne Podi bill', () => {
    // ORD-0442, 8 rounds. Every stored round total is a clean 2dp value; only
    // the running sum was wrong, and the Orders list showed
    // ₹1209.9999999999998.
    // The actual eight round totals of ORD-0442, read from production.
    const rounds = [365.52, 142.85, 134.45, 100.83, 134.44, 126.04, 142.85, 63.02];
    const naive = rounds.reduce((s, n) => s + n, 0);
    expect(naive).toBe(1209.9999999999998); // the bug, exactly as shown on screen
    expect(sumMoney(rounds)).toBe(1210);   // the fix
  });

  it('rounds the classic binary cases', () => {
    expect(money(0.1 + 0.2)).toBe(0.3);
    expect(money(1209.9999999999998)).toBe(1210);
    expect(money(63.019999999999996)).toBe(63.02);
  });

  it('keeps an exact amount exact', () => {
    expect(money(1210)).toBe(1210);
    expect(money(63.02)).toBe(63.02);
    expect(money(0)).toBe(0);
  });

  it('rounds half up at the paise boundary', () => {
    expect(money(2.345)).toBe(2.35);
    expect(money(1.005)).toBe(1.01);
  });

  it('treats junk as zero rather than NaN', () => {
    // A NaN in a total poisons every later sum and renders as "₹NaN".
    expect(money(undefined)).toBe(0);
    expect(money(null)).toBe(0);
    expect(money('abc')).toBe(0);
    expect(money(Infinity)).toBe(0);
  });
});

describe('sumMoney', () => {
  it('reads an amount off each row', () => {
    const rows = [{ total: 63.02 }, { total: 142.85 }, { total: 126.04 }];
    expect(sumMoney(rows, (r) => r.total)).toBe(331.91);
  });

  it('skips rows with no amount instead of producing NaN', () => {
    expect(sumMoney([{ t: 10 }, {}, { t: 5.5 }], (r) => r.t)).toBe(15.5);
  });

  it('handles empty and missing input', () => {
    expect(sumMoney([])).toBe(0);
    expect(sumMoney(null)).toBe(0);
    expect(sumMoney(undefined, (r) => r.x)).toBe(0);
  });

  it('rounds once at the end, not per row', () => {
    // Rounding each row first would lose a paise on every line.
    expect(sumMoney([0.004, 0.004, 0.004])).toBe(0.01);
  });
});
