import { describe, it, expect } from 'vitest';
import { parseDeliveryFee, MAX_DELIVERY_FEE } from '../deliveryFee.js';

describe('parseDeliveryFee (BUG-025)', () => {
  it('blank is a 0 fee, not an error', () => {
    expect(parseDeliveryFee('')).toEqual({ fee: 0, error: null });
    expect(parseDeliveryFee(undefined)).toEqual({ fee: 0, error: null });
  });
  it('a valid fee passes through, rounded to paise', () => {
    expect(parseDeliveryFee('40')).toEqual({ fee: 40, error: null });
    expect(parseDeliveryFee('0')).toEqual({ fee: 0, error: null });
    expect(parseDeliveryFee('12.345')).toEqual({ fee: 12.35, error: null });
    expect(parseDeliveryFee(String(MAX_DELIVERY_FEE))).toEqual({ fee: MAX_DELIVERY_FEE, error: null });
  });
  it('negative, non-numeric and over-limit are errors and never reach the total', () => {
    for (const bad of ['-20', '-0.5', 'abc', '1e9', String(MAX_DELIVERY_FEE + 1)]) {
      const r = parseDeliveryFee(bad);
      expect(r.fee).toBe(0);
      expect(r.error).toBeTruthy();
    }
    expect(parseDeliveryFee('-20').error).toMatch(/negative/);
  });
});
