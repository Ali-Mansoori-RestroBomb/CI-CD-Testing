// client/src/pages/owner/__tests__/ordersPagePullToRefresh.test.jsx
//
// OrdersPage hands fetchOrders straight to usePullToRefresh. The gesture races that
// callback against the 10s cap and holds a 400ms floor, so a fetchOrders that fires
// the request and returns undefined resolved the race immediately — the arrow spun
// 400ms and stopped while the list was still loading.
//
// Mocking style follows ordersRowActions.test.jsx, the existing render-the-real-page
// test for this component; usePullToRefresh is stubbed so the callback it is handed
// can be called directly, which is the contract under test.
import { render, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('qrcode.react', () => ({ QRCodeSVG: (p) => <svg data-testid="upi-qr" {...p} /> }));

const { getMock } = vi.hoisted(() => ({ getMock: vi.fn() }));
vi.mock('../../../api/axiosInstance.js', () => ({
  default: { get: getMock, post: vi.fn(() => Promise.resolve({ data: {} })), patch: vi.fn(() => Promise.resolve({ data: {} })) },
}));
vi.mock('../../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ user: { restaurantId: 'r1', role: 'owner' } }),
}));
vi.mock('../../../context/RestaurantContext.jsx', () => ({
  useRestaurant: () => ({ _id: 'r1', segment: 'cafe', settings: { printerType: 'none' }, plan: { tier: 'growth', isActive: true, features: [] }, flags: {}, integrations: {} }),
}));
vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom');
  return { ...actual, useSearchParams: () => [new URLSearchParams(), vi.fn()] };
});
vi.mock('../../../hooks/useSocket.js', () => ({ useSocket: () => null }));
vi.mock('../../../hooks/useAggregatorRing.js', () => ({ default: () => ({ pendingOrder: null, secondsRemaining: 0, dismiss: vi.fn() }) }));
vi.mock('../../../services/printDispatcher.js', () => ({ dispatchPrint: vi.fn(() => Promise.resolve()) }));
vi.mock('../../../components/owner/KotReprintMenu.jsx', () => ({ default: () => null }));
vi.mock('./OrderDetailDrawer.jsx', () => ({ default: () => null }));

const { usePullToRefreshMock } = vi.hoisted(() => ({
  usePullToRefreshMock: vi.fn(() => ({ state: 'idle', distance: 0 })),
}));
vi.mock('../../../hooks/usePullToRefresh.js', () => ({
  default: (...args) => usePullToRefreshMock(...args),
}));

import OrdersPage from '../OrdersPage.jsx';

function deferred() {
  let resolve;
  const promise = new Promise((r) => { resolve = r; });
  return { promise, resolve };
}

beforeEach(() => {
  vi.clearAllMocks();
  getMock.mockImplementation((url) => {
    if (String(url).includes('/orders/summary')) return Promise.resolve({ data: {} });
    if (String(url).includes('/riders')) return Promise.resolve({ data: [] });
    return Promise.resolve({ data: { orders: [], total: 0 } });
  });
});

describe('OrdersPage — the pull callback settles on the request', () => {
  it('returns a promise that stays pending until the orders request lands', async () => {
    render(<OrdersPage />);
    await waitFor(() => expect(usePullToRefreshMock).toHaveBeenCalled());

    const onRefresh = usePullToRefreshMock.mock.calls.at(-1)[0];

    const inFlight = deferred();
    getMock.mockImplementationOnce(() => inFlight.promise);

    let settled = false;
    const returned = onRefresh();
    expect(typeof returned?.then).toBe('function');
    returned.then(() => { settled = true; });

    await Promise.resolve();
    expect(settled).toBe(false);

    inFlight.resolve({ data: { orders: [], total: 0 } });
    await waitFor(() => expect(settled).toBe(true));
  });
});
