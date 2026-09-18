// TableMapPage had NO socket listener of any kind before this — it learned about
// every table/order/bill change purely by polling GET .../orders/active-by-table
// every 20 seconds (POLL_INTERVAL_MS), the exact same endpoint SpotMapPage polls.
// This gives it the same socket wiring SpotMapPage already has (see
// spotMapPageTableUpdatedSocket.test.jsx), so the 20s poll becomes a fallback
// instead of the only signal.
import { render, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('react-router-dom', async (orig) => {
  const actual = await orig();
  return { ...actual, useNavigate: () => vi.fn(), useSearchParams: () => [new URLSearchParams(), vi.fn()] };
});

vi.mock('../../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ user: { restaurantId: 'r1', role: 'owner' } }),
}));
vi.mock('../../../context/RestaurantContext.jsx', () => ({
  useRestaurant: () => ({ _id: 'r1', flags: {}, settings: {}, paymentConfig: {} }),
}));

const { handlers } = vi.hoisted(() => ({ handlers: {} }));
vi.mock('../../../hooks/useSocket.js', () => ({
  useSocket: () => ({
    on: (event, cb) => { handlers[event] = cb; },
    off: (event) => { delete handlers[event]; },
    emit: vi.fn(),
  }),
}));

const { getMock } = vi.hoisted(() => ({ getMock: vi.fn() }));
vi.mock('../../../api/axiosInstance.js', () => ({
  default: { get: (...args) => getMock(...args), post: vi.fn(), patch: vi.fn() },
}));

import TableMapPage from '../TableMapPage.jsx';

describe('TableMapPage — socket wiring (was pure polling)', () => {
  beforeEach(() => {
    getMock.mockReset();
    getMock.mockImplementation((url) => {
      if (url.includes('/orders/active-by-table')) return Promise.resolve({ data: { tables: [] } });
      return Promise.resolve({ data: [] });
    });
  });

  it('registers a listener for table:updated, order:updated and bill:requested', async () => {
    render(<TableMapPage />);
    await waitFor(() => expect(handlers['table:updated']).toBeTypeOf('function'));
    expect(handlers['order:updated']).toBeTypeOf('function');
    expect(handlers['bill:requested']).toBeTypeOf('function');
  });

  it('re-fetches the table grid when table:updated fires', async () => {
    render(<TableMapPage />);
    await waitFor(() => expect(handlers['table:updated']).toBeTypeOf('function'));

    const callsBefore = getMock.mock.calls.filter((c) => String(c[0]).includes('/orders/active-by-table')).length;
    handlers['table:updated']();

    await waitFor(() => {
      const callsAfter = getMock.mock.calls.filter((c) => String(c[0]).includes('/orders/active-by-table')).length;
      expect(callsAfter).toBeGreaterThan(callsBefore);
    });
  });
});
