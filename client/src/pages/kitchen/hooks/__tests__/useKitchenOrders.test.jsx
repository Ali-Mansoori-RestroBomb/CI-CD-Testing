// client/src/pages/kitchen/hooks/__tests__/useKitchenOrders.test.jsx
//
// fetchOrders is what the KDS hands to usePullToRefresh. The hook races it against a
// 10s cap and holds a 400ms floor, so a fetchOrders that starts a request and returns
// undefined makes the arrow spin for exactly 400ms and stop — on a till on mobile
// data, "refreshed, nothing new" while the board is still loading.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';

vi.mock('../../../../api/axiosInstance.js', () => ({
  default: { get: vi.fn(() => Promise.resolve({ data: [] })) },
}));
vi.mock('../../kitchenUtils.js', async () => {
  const actual = await vi.importActual('../../kitchenUtils.js');
  return { ...actual, playOverdueBeep: vi.fn() };
});

import axios from '../../../../api/axiosInstance.js';
import useKitchenOrders from '../useKitchenOrders.js';

function deferred() {
  let resolve;
  const promise = new Promise((r) => { resolve = r; });
  return { promise, resolve };
}

beforeEach(() => {
  axios.get.mockReset();
  axios.get.mockResolvedValue({ data: [] });
});

describe('useKitchenOrders.fetchOrders', () => {
  it('returns a promise that settles only when the request does', async () => {
    const { result } = renderHook(() =>
      useKitchenOrders({ restaurantId: 'r1', railMode: false, activeStation: 'All', socket: null })
    );
    await waitFor(() => expect(axios.get).toHaveBeenCalled());

    const inFlight = deferred();
    axios.get.mockReturnValueOnce(inFlight.promise);

    let settled = false;
    const returned = result.current.fetchOrders();
    expect(typeof returned?.then).toBe('function');
    returned.then(() => { settled = true; });

    await Promise.resolve();
    expect(settled).toBe(false); // still in flight

    inFlight.resolve({ data: [] });
    await waitFor(() => expect(settled).toBe(true));
  });

  it('still returns a promise when there is no restaurant to fetch for', async () => {
    const { result } = renderHook(() =>
      useKitchenOrders({ restaurantId: null, railMode: false, activeStation: 'All', socket: null })
    );
    await expect(result.current.fetchOrders()).resolves.toBeUndefined();
  });
});

describe('the station filter is not a rail-mode feature', () => {
  // It used to be gated on railMode, so a cafe or QSR board never even asked the
  // server for one station — and those kitchens have stations too. Picking one on
  // a counter board silently showed the whole kitchen's work.
  const paramsOfLastCall = () => axios.get.mock.calls.at(-1)[1].params;

  it('asks for the station on a counter board', async () => {
    renderHook(() =>
      useKitchenOrders({ restaurantId: 'r1', railMode: false, activeStation: 'Coffee', socket: null })
    );
    await waitFor(() => expect(axios.get).toHaveBeenCalled());
    expect(paramsOfLastCall().station).toBe('Coffee');
  });

  it('still asks on a rail board', async () => {
    renderHook(() =>
      useKitchenOrders({ restaurantId: 'r1', railMode: true, activeStation: 'Tandoor', socket: null })
    );
    await waitFor(() => expect(axios.get).toHaveBeenCalled());
    expect(paramsOfLastCall().station).toBe('Tandoor');
  });

  it('sends nothing for All, so the default board is unchanged', async () => {
    renderHook(() =>
      useKitchenOrders({ restaurantId: 'r1', railMode: false, activeStation: 'All', socket: null })
    );
    await waitFor(() => expect(axios.get).toHaveBeenCalled());
    expect(paramsOfLastCall().station).toBeUndefined();
  });

  it('refetches when the station changes', async () => {
    const { rerender } = renderHook(
      ({ activeStation }) => useKitchenOrders({ restaurantId: 'r1', railMode: false, activeStation, socket: null }),
      { initialProps: { activeStation: 'Coffee' } }
    );
    await waitFor(() => expect(paramsOfLastCall().station).toBe('Coffee'));
    rerender({ activeStation: 'Food' });
    await waitFor(() => expect(paramsOfLastCall().station).toBe('Food'));
  });
});
