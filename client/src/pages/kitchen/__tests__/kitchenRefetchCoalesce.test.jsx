// The KDS reloaded its whole board on every order:updated — including a settle,
// which changes nothing the kitchen sees. Benne Podi Ahmedabad's KDS hung through
// a 40-order bulk settle (40 reloads in a minute). Payment-only updates now skip
// the reload, and real changes in a burst share one.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';

vi.mock('../../../api/axiosInstance.js', () => ({ default: { get: vi.fn() } }));
import axios from '../../../api/axiosInstance.js';
import useKitchenOrders, { kitchenFingerprint, KITCHEN_REFETCH_COALESCE_MS } from '../hooks/useKitchenOrders.js';

function fakeSocket() {
  const handlers = {};
  return {
    on: (ev, fn) => { handlers[ev] = fn; },
    off: (ev) => { delete handlers[ev]; },
    fire: (ev, payload) => handlers[ev]?.(payload),
  };
}

const order = { _id: 'o1', status: 'preparing', items: [{ _id: 'i1', name: 'Dose', quantity: 1 }], payment: { status: 'pending' } };

describe('KDS socket refetches', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    axios.get.mockResolvedValue({ data: { orders: [order], total: 1 } });
  });

  it('kitchenFingerprint sees a payment change only when the board shows payment', () => {
    const unpaid = { status: 'preparing', items: [], payment: { status: 'pending' } };
    const paid = { ...unpaid, payment: { status: 'paid' } };
    expect(kitchenFingerprint(paid)).toBe(kitchenFingerprint(unpaid));
    expect(kitchenFingerprint(paid, { trackPayment: true })).not.toBe(kitchenFingerprint(unpaid, { trackPayment: true }));
  });

  it('kitchenFingerprint ignores payment / customer changes, not status or items', () => {
    const paid = { ...order, payment: { status: 'paid' }, customerName: 'Asha' };
    expect(kitchenFingerprint(paid)).toBe(kitchenFingerprint(order));
    expect(kitchenFingerprint({ ...order, status: 'ready' })).not.toBe(kitchenFingerprint(order));
    expect(kitchenFingerprint({ ...order, items: [...order.items, { _id: 'i2', name: 'Vada', quantity: 1 }] }))
      .not.toBe(kitchenFingerprint(order));
  });

  it('a settle of an order already on the board does not reload it', async () => {
    const socket = fakeSocket();
    renderHook(() => useKitchenOrders({ restaurantId: 'r1', socket }));
    await waitFor(() => expect(axios.get).toHaveBeenCalledTimes(1));
    await waitFor(() => {}); // let the first board land in state

    act(() => { socket.fire('order:updated', { ...order, payment: { status: 'paid' } }); });
    await new Promise((r) => setTimeout(r, KITCHEN_REFETCH_COALESCE_MS + 100));
    expect(axios.get).toHaveBeenCalledTimes(1);
  });

  it('a burst of real changes shares one reload', async () => {
    const socket = fakeSocket();
    renderHook(() => useKitchenOrders({ restaurantId: 'r1', socket }));
    await waitFor(() => expect(axios.get).toHaveBeenCalledTimes(1));

    act(() => {
      for (let i = 0; i < 10; i += 1) socket.fire('order:new', { _id: `n${i}` });
      socket.fire('order:updated', { ...order, status: 'ready' });
    });
    await waitFor(() => expect(axios.get).toHaveBeenCalledTimes(2), { timeout: KITCHEN_REFETCH_COALESCE_MS + 1000 });
    await new Promise((r) => setTimeout(r, KITCHEN_REFETCH_COALESCE_MS + 100));
    expect(axios.get).toHaveBeenCalledTimes(2);
  });
});
