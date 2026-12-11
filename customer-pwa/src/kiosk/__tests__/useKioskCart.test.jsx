/**
 * Vitest: useKioskCart — cart state with size-variant + add-on pricing
 * - unit line price = variant price (or base) + Σ add-on priceAdjust
 * - lineId is stable per (itemId + variantKey + sorted addOn ids); adding a
 *   matching line merges qty instead of creating a new line
 */
import { describe, it, expect } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useKioskCart } from '../useKioskCart.js';

const big = {
  _id: 'p1',
  name: 'Big Crunch',
  price: 79,
  priceVariants: [{ key: 'big', label: 'Big', price: 149 }],
};

describe('useKioskCart', () => {
  it('prices variant + add-ons and merges lines', () => {
    const { result } = renderHook(() => useKioskCart());

    act(() =>
      result.current.add(big, {
        variantKey: 'big',
        variantLabel: 'Big',
        addOns: [{ id: 'cheese', label: 'Extra Cheese', priceAdjust: 20 }],
        qty: 1,
      })
    );
    expect(result.current.total).toBe(169);

    act(() =>
      result.current.add(big, {
        variantKey: 'big',
        variantLabel: 'Big',
        addOns: [{ id: 'cheese', label: 'Extra Cheese', priceAdjust: 20 }],
        qty: 1,
      })
    );
    expect(result.current.count).toBe(2);
    expect(result.current.items).toHaveLength(1); // merged
    expect(result.current.total).toBe(338);
  });
});
