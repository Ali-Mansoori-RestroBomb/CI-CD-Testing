import { describe, it, expect } from 'vitest';
import { fastPayMethods, resolvePayAction, nextArmedMethod } from '../fastPay.js';

const on = { flags: { fastPayChips: true } };
const off = { flags: { fastPayChips: false } };

describe('fastPayMethods', () => {
  it('offers cash and UPI at a store with the flag on', () => {
    expect(fastPayMethods(on)).toEqual(['cash', 'upi']);
  });

  it('offers nothing at a store without the flag — the chips must not render', () => {
    expect(fastPayMethods(off)).toEqual([]);
    expect(fastPayMethods(undefined)).toEqual([]);
    expect(fastPayMethods({})).toEqual([]);
  });
});

describe('nextArmedMethod', () => {
  it('arms the method that was tapped', () => {
    expect(nextArmedMethod(null, 'cash')).toBe('cash');
  });

  it('disarms when the armed chip is tapped again, so a wrong pick is one tap to undo', () => {
    expect(nextArmedMethod('cash', 'cash')).toBe(null);
  });

  it('switches straight from one method to the other', () => {
    expect(nextArmedMethod('cash', 'upi')).toBe('upi');
  });
});

describe('resolvePayAction', () => {
  it('opens the settle sheet when no chip is armed — today behaviour is untouched', () => {
    expect(resolvePayAction({ restaurant: on, armed: null })).toEqual({ kind: 'sheet' });
  });

  it('punches straight through with the armed method', () => {
    expect(resolvePayAction({ restaurant: on, armed: 'cash' }))
      .toEqual({ kind: 'punch', paymentMethod: 'cash' });
  });

  it('opens the sheet even with a method armed when the flag is off', () => {
    // Guards a stale `armed` left in component state if the flag is turned off
    // underneath an open screen: the fallback must be the sheet, never a
    // silent settle at a store that never opted in.
    expect(resolvePayAction({ restaurant: off, armed: 'cash' })).toEqual({ kind: 'sheet' });
  });

  it('opens the sheet for a method that is not one of the chips', () => {
    expect(resolvePayAction({ restaurant: on, armed: 'card' })).toEqual({ kind: 'sheet' });
    expect(resolvePayAction({ restaurant: on, armed: 'split' })).toEqual({ kind: 'sheet' });
  });

  it('refuses to punch an empty cart however the chip is armed', () => {
    expect(resolvePayAction({ restaurant: on, armed: 'cash', isEmpty: true })).toEqual({ kind: 'none' });
    expect(resolvePayAction({ restaurant: on, armed: null, isEmpty: true })).toEqual({ kind: 'none' });
  });

  it('sends the same paymentMethod value the settle sheet sends, so the punch body is identical', () => {
    // SettleSheet's onConfirm body is { paymentMethod } (SettleSheet.jsx:118
    // METHOD_LABELS) and SuperFlashScreen's punch reads paymentBody.paymentMethod
    // (SuperFlashScreen.jsx:348). Anything else here would punch an unpaid order.
    const { paymentMethod } = resolvePayAction({ restaurant: on, armed: 'upi' });
    expect(['cash', 'upi', 'card', 'split']).toContain(paymentMethod);
    expect(paymentMethod).toBe('upi');
  });
});
