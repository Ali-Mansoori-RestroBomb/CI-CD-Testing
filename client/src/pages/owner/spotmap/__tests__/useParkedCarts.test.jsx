import { renderHook, act, waitFor } from '@testing-library/react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { useParkedCarts } from '../useParkedCarts.js';

describe('useParkedCarts', () => {
  const TEST_RID = 'test-restaurant-123';
  const STORAGE_KEY = `rb_parked_${TEST_RID}`;

  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
  });

  afterEach(() => {
    localStorage.clear();
  });

  it('should initialize with empty parked array', () => {
    const { result } = renderHook(() => useParkedCarts(TEST_RID));
    expect(result.current.parked).toEqual([]);
  });

  it('should park a cart and persist to localStorage', async () => {
    const { result } = renderHook(() => useParkedCarts(TEST_RID));
    const testCart = { customerName: 'Aman', items: [{ name: 'Chai', price: 30 }] };

    act(() => {
      result.current.park(testCart);
    });

    await waitFor(() => {
      expect(result.current.parked).toHaveLength(1);
    });

    expect(result.current.parked[0]).toMatchObject({
      cart: testCart,
    });
    expect(result.current.parked[0].id).toBeDefined();
    expect(result.current.parked[0].at).toBeDefined();

    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY));
    expect(stored).toHaveLength(1);
    expect(stored[0].cart).toEqual(testCart);
  });

  it('should generate unique ids for each parked cart', async () => {
    const { result } = renderHook(() => useParkedCarts(TEST_RID));
    const cart1 = { customerName: 'Aman', items: [{ name: 'x' }] };
    const cart2 = { customerName: 'Bhavna', items: [{ name: 'y' }] };

    let id1, id2;
    act(() => {
      result.current.park(cart1);
    });

    await waitFor(() => {
      expect(result.current.parked).toHaveLength(1);
    });
    id1 = result.current.parked[0].id;

    act(() => {
      result.current.park(cart2);
    });

    await waitFor(() => {
      expect(result.current.parked).toHaveLength(2);
    });
    id2 = result.current.parked[1].id;

    expect(id1).not.toBe(id2);
  });

  it('resume should return the cart and remove it from parked', async () => {
    const { result } = renderHook(() => useParkedCarts(TEST_RID));
    const testCart = { customerName: 'Aman', items: [{ name: 'Chai' }] };

    let cartId;
    act(() => {
      result.current.park(testCart);
    });

    await waitFor(() => {
      expect(result.current.parked).toHaveLength(1);
    });
    cartId = result.current.parked[0].id;

    let resumedCart;
    act(() => {
      resumedCart = result.current.resume(cartId);
    });

    await waitFor(() => {
      expect(result.current.parked).toHaveLength(0);
    });

    expect(resumedCart).toEqual(testCart);

    const stored = localStorage.getItem(STORAGE_KEY);
    expect(JSON.parse(stored || '[]')).toHaveLength(0);
  });

  it('remove should delete without returning', async () => {
    const { result } = renderHook(() => useParkedCarts(TEST_RID));
    const testCart = { customerName: 'Aman', items: [{ name: 'Chai' }] };

    let cartId;
    act(() => {
      result.current.park(testCart);
    });

    await waitFor(() => {
      expect(result.current.parked).toHaveLength(1);
    });
    cartId = result.current.parked[0].id;

    act(() => {
      result.current.remove(cartId);
    });

    await waitFor(() => {
      expect(result.current.parked).toHaveLength(0);
    });

    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
    expect(stored).toHaveLength(0);
  });

  it('should rehydrate from localStorage on mount', () => {
    const testCart = { customerName: 'Aman', items: [{ name: 'Chai' }] };
    const stored = [
      { id: 'test-id-1', cart: testCart, at: new Date().toISOString() },
    ];
    localStorage.setItem(STORAGE_KEY, JSON.stringify(stored));

    const { result } = renderHook(() => useParkedCarts(TEST_RID));

    expect(result.current.parked).toHaveLength(1);
    expect(result.current.parked[0].cart).toEqual(testCart);
    expect(result.current.parked[0].id).toBe('test-id-1');
  });

  it('should handle corrupted localStorage gracefully', () => {
    localStorage.setItem(STORAGE_KEY, 'invalid json {]');

    const { result } = renderHook(() => useParkedCarts(TEST_RID));

    expect(result.current.parked).toEqual([]);
  });

  it('should park multiple carts and manage them independently', async () => {
    const { result } = renderHook(() => useParkedCarts(TEST_RID));
    const cart1 = { customerName: 'Aman', items: [{ name: 'x' }] };
    const cart2 = { customerName: 'Bhavna', items: [{ name: 'y' }] };
    const cart3 = { customerName: 'Chirag', items: [{ name: 'z' }] };

    let id1, id2, id3;
    act(() => {
      result.current.park(cart1);
    });

    await waitFor(() => {
      expect(result.current.parked).toHaveLength(1);
    });
    id1 = result.current.parked[0].id;

    act(() => {
      result.current.park(cart2);
    });

    await waitFor(() => {
      expect(result.current.parked).toHaveLength(2);
    });
    id2 = result.current.parked[1].id;

    act(() => {
      result.current.park(cart3);
    });

    await waitFor(() => {
      expect(result.current.parked).toHaveLength(3);
    });
    id3 = result.current.parked[2].id;

    act(() => {
      result.current.remove(id2);
    });

    await waitFor(() => {
      expect(result.current.parked).toHaveLength(2);
    });
    expect(result.current.parked.map((p) => p.id)).toEqual([id1, id3]);

    let resumed;
    act(() => {
      resumed = result.current.resume(id1);
    });

    await waitFor(() => {
      expect(result.current.parked).toHaveLength(1);
    });
    expect(resumed).toEqual(cart1);
    expect(result.current.parked[0].id).toBe(id3);
  });
});
