import { describe, it, expect } from 'vitest';
import { resolveCounterExperience, initialKioskStage, idleEnabled, showExitHotspot, autoResetSecondsFor, shouldRedirectSelfPay, resolveUsual, cartItemIds, loyaltyPreview, resolveCurated, redeemPreview, holdsScreen } from '../kioskMode.js';

describe('resolveCounterExperience', () => {
  it('kiosk when set', () => expect(resolveCounterExperience({ selfOrderExperience: 'kiosk' })).toBe('kiosk'));
  it('standard by default', () => {
    expect(resolveCounterExperience({})).toBe('standard');
    expect(resolveCounterExperience(null)).toBe('standard');
    expect(resolveCounterExperience({ selfOrderExperience: 'weird' })).toBe('standard');
  });
});

describe('kiosk mode gates', () => {
  it('initial stage', () => {
    expect(initialKioskStage('phone')).toBe('orderType');
    expect(initialKioskStage('tablet')).toBe('attract');
  });
  it('idle only on tablet past attract', () => {
    expect(idleEnabled('tablet', 'menu')).toBe(true);
    expect(idleEnabled('tablet', 'attract')).toBe(false);
    expect(idleEnabled('phone', 'menu')).toBe(false);
  });
  it('exit hotspot only on tablet', () => {
    expect(showExitHotspot('tablet')).toBe(true);
    expect(showExitHotspot('phone')).toBe(false);
  });
  it('auto-reset only on tablet (phone never auto-resets to attract)', () => {
    expect(autoResetSecondsFor('tablet', 15)).toBe(15);
    expect(autoResetSecondsFor('phone', 15)).toBeNull();
    expect(autoResetSecondsFor('phone', undefined)).toBeNull();
  });
});

describe('shouldRedirectSelfPay', () => {
  it('phone + redirectUrl → true', () => expect(shouldRedirectSelfPay('phone', 'https://x')).toBe(true));
  it('phone + no url → false', () => expect(shouldRedirectSelfPay('phone', undefined)).toBe(false));
  it('tablet never redirects', () => expect(shouldRedirectSelfPay('tablet', 'https://x')).toBe(false));
});

describe('resolveUsual', () => {
  it('returns last_order_items when present', () => {
    const items = [{ menuItemId: 'm1', name: 'Tea', quantity: 2 }];
    expect(resolveUsual({ brain: { last_order_items: items } })).toEqual(items);
  });
  it('null when empty or missing', () => {
    expect(resolveUsual({ brain: { last_order_items: [] } })).toBeNull();
    expect(resolveUsual({ brain: {} })).toBeNull();
    expect(resolveUsual(null)).toBeNull();
  });
});

describe('cartItemIds', () => {
  it('distinct item ids', () => expect(cartItemIds([{ itemId: 'a' }, { itemId: 'a' }, { itemId: 'b' }])).toEqual(['a', 'b']));
  it('empty safe', () => expect(cartItemIds()).toEqual([]));
});

describe('loyaltyPreview', () => {
  it('floor(total/100 * rate)', () => {
    expect(loyaltyPreview(250, 5)).toBe(12);
    expect(loyaltyPreview(0, 5)).toBe(0);
    expect(loyaltyPreview(100, 0)).toBe(0);
    expect(loyaltyPreview(undefined, undefined)).toBe(0);
  });
});

describe('resolveCurated', () => {
  const byId = { m1: { _id: 'm1', name: 'A', isAvailable: true }, m2: { _id: 'm2', name: 'B' } };
  it('resolves both id shapes, in order, de-duped, available only', () => {
    const out = resolveCurated([{ menuItemId: 'm1' }, { _id: 'm2' }, { menuItemId: 'm1' }, { _id: 'gone' }], byId);
    expect(out.map((i) => i._id)).toEqual(['m1', 'm2']);
  });
  it('skips unavailable + empty-safe', () => {
    expect(resolveCurated([{ _id: 'm3' }], { m3: { _id: 'm3', isAvailable: false } })).toEqual([]);
    expect(resolveCurated(null, byId)).toEqual([]);
  });
});

describe('redeemPreview', () => {
  it('caps by points and bill, respects min, mirrors previewRedeem', () => {
    // full 146 pts fit the ₹360 bill: 146 × 0.5 = 73
    expect(redeemPreview(146, 360, 0.5, 50)).toEqual({ points: 146, amount: 73 });
    // ₹80 bill caps redeemable to floor(80/0.5)=160; 146 < 160 → 146 pts, 73
    expect(redeemPreview(146, 80, 0.5, 50)).toEqual({ points: 146, amount: 73 });
    // ₹40 bill caps to floor(40/0.5)=80; 146 clamps to 80 → 80 × 0.5 = 40
    expect(redeemPreview(146, 40, 0.5, 50)).toEqual({ points: 80, amount: 40 });
    // below min (40 < 50) → nothing
    expect(redeemPreview(40, 360, 0.5, 50)).toEqual({ points: 0, amount: 0 });
    // no per-point value → nothing
    expect(redeemPreview(146, 360, 0, 50)).toEqual({ points: 0, amount: 0 });
  });
});

describe('holdsScreen', () => {
  it('only an owner-launched kiosk on a store with it on', () => {
    expect(holdsScreen('tablet', { screenLock: true })).toBe(true);
    expect(holdsScreen('tablet', { screenLock: false })).toBe(false);
    expect(holdsScreen('tablet', null)).toBe(false);
  });
  it("never a customer's own phone", () => {
    expect(holdsScreen('phone', { screenLock: true })).toBe(false);
  });
});
