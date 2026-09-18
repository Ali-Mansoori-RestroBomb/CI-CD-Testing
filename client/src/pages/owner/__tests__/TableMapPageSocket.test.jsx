// TableMapPage had NO socket listener of any kind before this — it learned about
// every table/order/bill change purely by polling GET .../orders/active-by-table
// every 20 seconds (POLL_INTERVAL_MS), the exact same endpoint SpotMapPage polls.
// This gives it the same socket wiring SpotMapPage already has (see
// spotMapPageTableUpdatedSocket.test.jsx), so the 20s poll becomes a fallback
// instead of the only signal.
import { render, waitFor, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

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

  // Trailing-edge throttle: two events fired back-to-back within the 2s window
  // must not be dropped — the second one is deferred and still fires a fetch
  // once the window elapses, instead of the old leading-edge behavior where a
  // dropped event inside the window meant no further refresh until the next
  // 30s fallback poll.
  describe('trailing-edge throttle', () => {
    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => { vi.useRealTimers(); });

    it('defers and still fires a refresh for the second of two rapid table:updated events', async () => {
      render(<TableMapPage />);
      // Flush the initial mount fetch + effects under fake timers (render()
      // already wraps mount in act, so the socket effect has run by now).
      await act(async () => { await Promise.resolve(); await Promise.resolve(); });
      expect(handlers['table:updated']).toBeTypeOf('function');

      const activeByTableCalls = () =>
        getMock.mock.calls.filter((c) => String(c[0]).includes('/orders/active-by-table')).length;

      const callsAfterMount = activeByTableCalls();

      // First event: leading edge, fires immediately.
      act(() => { handlers['table:updated'](); });
      expect(activeByTableCalls()).toBe(callsAfterMount + 1);

      // Second event arrives well inside the 2s window — must be deferred, not dropped.
      act(() => { handlers['table:updated'](); });
      expect(activeByTableCalls()).toBe(callsAfterMount + 1); // not yet — still throttled

      // Advance past the throttle window: the deferred call must now fire.
      await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
      expect(activeByTableCalls()).toBe(callsAfterMount + 2);
    });
  });
});
