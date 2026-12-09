// Unit tests for flattenBillOrders — the bill-round merge that powers the running
// order sheet's per-line quantity (and the + button's "increase quantity" UX).
import { describe, it, expect } from 'vitest';
import { flattenBillOrders } from '../useSpotMapData.js';

describe('flattenBillOrders', () => {
  it('merges identical items across order rounds into one line with summed qty', () => {
    const orders = [
      { _id: 'o1', items: [{ _id: 'i1', menuItemId: 'm1', name: 'Momo', price: 180, quantity: 1 }] },
      { _id: 'o2', items: [{ _id: 'i2', menuItemId: 'm1', name: 'Momo', price: 180, quantity: 1 }] },
    ];
    const out = flattenBillOrders(orders);
    expect(out).toHaveLength(1);
    expect(out[0].quantity).toBe(2);
    expect(out[0].lineTotal).toBe(360);
    expect(out[0].refs).toEqual([
      { orderId: 'o1', itemId: 'i1' },
      { orderId: 'o2', itemId: 'i2' },
    ]);
  });

  it('keeps different variants / prices / modifiers as separate lines', () => {
    const orders = [
      { _id: 'o1', items: [
        { _id: 'i1', menuItemId: 'm1', name: 'Momo', price: 180, quantity: 1, variantKey: 'pc6' },
        { _id: 'i2', menuItemId: 'm1', name: 'Momo', price: 120, quantity: 1, variantKey: 'pc4' },
        { _id: 'i3', menuItemId: 'm1', name: 'Momo', price: 180, quantity: 1, variantKey: 'pc6',
          selectedModifiers: [{ modifierGroupId: 'g1', optionId: 'cheese' }] },
      ] },
    ];
    const out = flattenBillOrders(orders);
    expect(out).toHaveLength(3);
  });

  it('merges the same variant + same modifiers regardless of modifier order', () => {
    const mods = (a, b) => [{ modifierGroupId: a, optionId: b }];
    const orders = [
      { _id: 'o1', items: [{ _id: 'i1', menuItemId: 'm1', name: 'X', price: 100, quantity: 1,
        selectedModifiers: [{ modifierGroupId: 'g1', optionId: 'a' }, { modifierGroupId: 'g2', optionId: 'b' }] }] },
      { _id: 'o2', items: [{ _id: 'i2', menuItemId: 'm1', name: 'X', price: 100, quantity: 1,
        selectedModifiers: [{ modifierGroupId: 'g2', optionId: 'b' }, { modifierGroupId: 'g1', optionId: 'a' }] }] },
    ];
    void mods;
    const out = flattenBillOrders(orders);
    expect(out).toHaveLength(1);
    expect(out[0].quantity).toBe(2);
  });

  it('never merges voided items — each keeps its own row', () => {
    const orders = [
      { _id: 'o1', items: [
        { _id: 'i1', menuItemId: 'm1', name: 'Momo', price: 180, quantity: 1 },
        { _id: 'i2', menuItemId: 'm1', name: 'Momo', price: 180, quantity: 1, billAdjustment: { voided: true } },
      ] },
    ];
    const out = flattenBillOrders(orders);
    expect(out).toHaveLength(2);
    const active = out.find((l) => !l.voided);
    const voided = out.find((l) => l.voided);
    expect(active.quantity).toBe(1);
    expect(voided.voided).toBe(true);
  });

  it('does not merge items missing a menuItemId (cannot be safely re-added)', () => {
    const orders = [
      { _id: 'o1', items: [{ _id: 'i1', name: 'Legacy', price: 50, quantity: 1 }] },
      { _id: 'o2', items: [{ _id: 'i2', name: 'Legacy', price: 50, quantity: 1 }] },
    ];
    const out = flattenBillOrders(orders);
    expect(out).toHaveLength(2);
    expect(out[0].refs).toEqual([{ orderId: 'o1', itemId: 'i1' }]);
  });

  it('handles empty / missing input', () => {
    expect(flattenBillOrders(undefined)).toEqual([]);
    expect(flattenBillOrders([])).toEqual([]);
    expect(flattenBillOrders([{ _id: 'o1' }])).toEqual([]);
  });
});
