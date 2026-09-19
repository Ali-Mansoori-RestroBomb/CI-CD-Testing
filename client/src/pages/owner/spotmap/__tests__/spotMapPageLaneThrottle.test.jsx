// A burst of order:new/order:updated events used to fire two /orders GETs
// (takeaway lane + delivery lane) PER EVENT on every open Spot Map screen.
// This locks in the throttled behaviour: one immediate lane refresh, then at
// most one more after the throttle window, no matter how many events land
// inside that window. See spotMapPageTableUpdatedSocket.test.jsx for the
// mocking convention this follows.
import { render, waitFor, act } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';

vi.mock('react-router-dom', async (orig) => {
  const actual = await orig();
  return { ...actual, useSearchParams: () => [new URLSearchParams(), vi.fn()] };
});

vi.mock('../../../../store/authStore.js', () => ({ useAuthStore: (sel) => sel({ user: { restaurantId: 'r1' } }) }));
vi.mock('../../../../context/RestaurantContext.jsx', () => ({
  useRestaurant: () => ({
    settings: { fastPos: {}, categoryColors: {}, discounts: [], charges: [], fastOrderMode: 'dine_in' },
    paymentConfig: { upiId: null },
  }),
}));

const { refreshTablesMock } = vi.hoisted(() => ({ refreshTablesMock: vi.fn() }));
vi.mock('../useSpotMapData.js', async (orig) => {
  const actual = await orig();
  return {
    ...actual,
    useSpotMapData: () => ({
      tables: [{ tableId: 't1', tableNumber: 1, status: 'free' }],
      menu: [], favorites: [], offers: [], loading: false,
      refresh: vi.fn(),
      refreshTables: refreshTablesMock,
    }),
  };
});
vi.mock('../../../../api/axiosInstance.js', () => ({
  default: { get: vi.fn(() => Promise.resolve({ data: [] })), post: vi.fn() },
}));

// vi.hoisted: the mock factory below runs before this file's own top-level
// statements, so a plain `const handlers = {}` referenced inside it would be a
// TDZ read at call time.
const { handlers } = vi.hoisted(() => ({ handlers: {} }));
vi.mock('../../../../hooks/useSocket.js', () => ({
  useSocket: () => ({
    on: (event, cb) => { handlers[event] = cb; },
    off: (event) => { delete handlers[event]; },
  }),
}));

import axios from '../../../../api/axiosInstance.js';
import SpotMapPage from '../SpotMapPage.jsx';

const laneCalls = () => axios.get.mock.calls.filter(([url, cfg]) => /\/orders$/.test(url) && cfg?.params?.scope === 'counter').length;

describe('SpotMapPage — order events refresh the lanes throttled, not per event', () => {
  it('a burst of order events fetches the takeaway lane once now and once after the window', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<SpotMapPage />);
    await waitFor(() => expect(handlers['order:updated']).toBeTypeOf('function'));
    const baseline = laneCalls();

    act(() => { handlers['order:updated'](); handlers['order:updated'](); handlers['order:new'](); });
    expect(laneCalls() - baseline).toBe(1);

    await act(async () => { vi.advanceTimersByTime(2000); });
    expect(laneCalls() - baseline).toBe(2);
    vi.useRealTimers();
  });
});

// The lanes are scope=counter and scope=delivery, which the server maps 1:1 to
// orderType. A dine-in event can't change either lane, yet at a dine-in store
// (Jalaram, 2026-09-19 11:15 IST) it made every open Spot Map fetch both —
// /orders pairs ~1s apart with the API process at 108% CPU.
describe('SpotMapPage — order events refresh only the lane the order belongs to', () => {
  const scopeCalls = (scope) => axios.get.mock.calls.filter(([url, cfg]) => /\/orders$/.test(url) && cfg?.params?.scope === scope).length;

  async function mountAndSettle() {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<SpotMapPage />);
    await waitFor(() => expect(handlers['order:updated']).toBeTypeOf('function'));
    // Let any throttle window opened by an earlier test close.
    await act(async () => { vi.advanceTimersByTime(2500); });
    return { counter: scopeCalls('counter'), delivery: scopeCalls('delivery') };
  }

  it('a dine-in event fetches neither lane but still refreshes the grid', async () => {
    const base = await mountAndSettle();
    const gridBefore = refreshTablesMock.mock.calls.length;
    act(() => { handlers['order:updated']({ _id: 'o1', orderType: 'dine_in' }); handlers['order:new']({ _id: 'o2', orderType: 'dine_in' }); });
    await act(async () => { vi.advanceTimersByTime(2500); });
    expect(scopeCalls('counter') - base.counter).toBe(0);
    expect(scopeCalls('delivery') - base.delivery).toBe(0);
    expect(refreshTablesMock.mock.calls.length).toBeGreaterThan(gridBefore);
    vi.useRealTimers();
  });

  it('a counter event fetches only the takeaway lane; a delivery event only the delivery lane', async () => {
    const base = await mountAndSettle();
    act(() => { handlers['order:updated']({ _id: 'o3', orderType: 'counter' }); });
    expect(scopeCalls('counter') - base.counter).toBe(1);
    expect(scopeCalls('delivery') - base.delivery).toBe(0);
    act(() => { handlers['order:updated']({ _id: 'o4', orderType: 'delivery' }); });
    expect(scopeCalls('delivery') - base.delivery).toBe(1);
    expect(scopeCalls('counter') - base.counter).toBe(1);
    vi.useRealTimers();
  });

  it('an event without orderType (partial payload) still refreshes both lanes', async () => {
    const base = await mountAndSettle();
    act(() => { handlers['order:updated']({ orderId: 'o5', status: 'ready' }); });
    expect(scopeCalls('counter') - base.counter).toBe(1);
    expect(scopeCalls('delivery') - base.delivery).toBe(1);
    vi.useRealTimers();
  });
});
