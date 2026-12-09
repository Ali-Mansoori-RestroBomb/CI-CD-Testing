import { describe, it, expect } from 'vitest';
import { resolveCashSource } from '../reserveDecision.js';

describe('resolveCashSource', () => {
  const yes = () => true;
  const no = () => false;
  const boom = () => { throw new Error('confirm should not be called'); };

  it('cash expense over today’s drawer → reserve when confirmed', () => {
    expect(resolveCashSource({ paymentMode: 'cash', amount: 3000, drawerExpected: 500, confirm: yes })).toBe('reserve');
  });
  it('cash expense over drawer → null (abort) when declined', () => {
    expect(resolveCashSource({ paymentMode: 'cash', amount: 3000, drawerExpected: 500, confirm: no })).toBe(null);
  });
  it('cash expense within drawer → drawer, no prompt', () => {
    expect(resolveCashSource({ paymentMode: 'cash', amount: 400, drawerExpected: 500, confirm: boom })).toBe('drawer');
  });
  it('no open drawer → drawer, no prompt', () => {
    expect(resolveCashSource({ paymentMode: 'cash', amount: 3000, drawerExpected: null, confirm: boom })).toBe('drawer');
  });
  it('non-cash expense → drawer, never prompts', () => {
    expect(resolveCashSource({ paymentMode: 'upi', amount: 3000, drawerExpected: 500, confirm: boom })).toBe('drawer');
  });
});
