// SpotMapPage already listens for order:new/order:updated to keep the grid live
// without waiting for the 15s fallback poll (see spotMapPagePullToRefresh.test.jsx
// for the mocking convention this follows). Two more staff-facing events already
// exist on the server but were never wired up here: table:updated (fired on table
// assignment, on settle, and on transfer/merge) and bill:requested (fired when a
// customer asks for the bill from the PWA). Both should refresh the grid the same
// way an order event does.
import { render, waitFor } from '@testing-library/react';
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

import SpotMapPage from '../SpotMapPage.jsx';

describe('SpotMapPage — table:updated and bill:requested socket wiring', () => {
  it('refreshes the grid when table:updated arrives', async () => {
    render(<SpotMapPage />);
    await waitFor(() => expect(handlers['table:updated']).toBeTypeOf('function'));

    refreshTablesMock.mockClear();
    handlers['table:updated']();

    expect(refreshTablesMock).toHaveBeenCalledTimes(1);
  });

  it('refreshes the grid when bill:requested arrives', async () => {
    render(<SpotMapPage />);
    await waitFor(() => expect(handlers['bill:requested']).toBeTypeOf('function'));

    refreshTablesMock.mockClear();
    handlers['bill:requested']();

    expect(refreshTablesMock).toHaveBeenCalledTimes(1);
  });
});
