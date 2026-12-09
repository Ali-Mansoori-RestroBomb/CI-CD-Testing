import { describe, it, expect } from 'vitest';
import { resolveSelfOrderPay } from '../layouts/selfOrderPay.js';

describe('resolveSelfOrderPay', () => {
  it('counter mode never charges online', () => {
    expect(resolveSelfOrderPay('counter', 'online')).toBe('counter');
  });
  it('online mode always charges online', () => {
    expect(resolveSelfOrderPay('online', 'counter')).toBe('online');
  });
  it('both mode honors the customer choice', () => {
    expect(resolveSelfOrderPay('both', 'online')).toBe('online');
    expect(resolveSelfOrderPay('both', 'counter')).toBe('counter');
  });
  it('both mode with no choice defaults to counter', () => {
    expect(resolveSelfOrderPay('both', undefined)).toBe('counter');
  });
  it('defaults to counter when mode is missing', () => {
    expect(resolveSelfOrderPay(undefined, undefined)).toBe('counter');
  });
});
