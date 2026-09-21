/**
 * Fix round 2 regression test (Task 5): a fresh dashboard load must fire
 * `/orders/today-summary` exactly once, not twice.
 *
 * Round 1 fixed the bug (Dashboard.jsx withholds TodayReportCard's
 * restaurantId — and NetTodayCard withholds its own fetch — until
 * useRestaurant() resolves) but the round-1 test rendered a local wrapper
 * that re-declared `restaurantId={restaurant ? restaurantId : undefined}`
 * itself, so reverting the real line in Dashboard.jsx broke no test. This
 * version renders the REAL `Dashboard.jsx` default export, so it actually
 * guards the shipped line.
 *
 * Before the fix (see round 1): Dashboard rendered NetTodayCard +
 * TodayReportCard while `useRestaurant()` was still null (OwnerLayout's own
 * /restaurants/me fetch hadn't resolved yet). Both cards fired
 * `{ preset: 'today' }` (no tz — shared, 1 call), then re-fired with
 * `{ preset: 'today', tz }` once the restaurant arrived — a different cache
 * key, so a 2nd call.
 */
import { render, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { vi, describe, it, expect, beforeEach } from 'vitest';

vi.mock('../../../api/axiosInstance.js', () => ({ default: { get: vi.fn(), post: vi.fn() } }));
import axios from '../../../api/axiosInstance.js';
import { _clearTodaySummaryCache } from '../../../api/todayReport.js';

vi.mock('../../../api/expenses.js', () => ({
  expensesSummary: vi.fn(() => Promise.resolve({ data: { byType: { expense: { total: 0 } } } })),
}));

vi.mock('../../../store/authStore.js', () => ({
  useAuthStore: (selector) => selector({ user: { restaurantId: 'r1' } }),
}));

vi.mock('../../../hooks/useSocket.js', () => ({ useSocket: () => null }));

vi.mock('../../../hooks/useAggregatorRing.js', () => ({
  default: () => ({ pendingOrder: null, secondsRemaining: 120, dismiss: vi.fn() }),
}));

let mockRestaurant = null;
vi.mock('../../../context/RestaurantContext.jsx', () => ({
  useRestaurant: () => mockRestaurant,
}));

// Unrelated children Dashboard.jsx mounts — stubbed so this test only observes
// the today-summary path. NetTodayCard and TodayReportCard are NOT stubbed:
// they're what's under test.
vi.mock('../../../components/owner/AdvisorCard.jsx', () => ({ default: () => null }));
vi.mock('../../../components/aggregator/AggregatorAlertBanner.jsx', () => ({ default: () => null }));
vi.mock('../../../components/aggregator/AggregatorRingModal.jsx', () => ({ default: () => null }));
vi.mock('../../../components/aggregator/AudioUnlockBanner.jsx', () => ({ default: () => null }));
vi.mock('../../../components/owner/DailyPulseCard.jsx', () => ({ default: () => null }));
vi.mock('../../../components/owner/ChurnPanel.jsx', () => ({ default: () => null }));
vi.mock('../../../components/LuckyBillCounter.jsx', () => ({ default: () => null }));

import Dashboard from '../Dashboard.jsx';

function summaryCalls() {
  return axios.get.mock.calls.filter(([url]) => url.includes('today-summary'));
}

describe('Dashboard (real component) — single today-summary fetch across the restaurant-context load', () => {
  beforeEach(() => {
    mockRestaurant = null;
    axios.get.mockReset();
    axios.get.mockImplementation((url) => {
      if (url.includes('today-summary')) return Promise.resolve({ data: { totals: { revenue: 0 } } });
      if (url.includes('pipeline-counts')) return Promise.resolve({ data: { received: 0, preparing: 0, ready: 0 } });
      return Promise.resolve({ data: {} });
    });
    axios.post.mockReset();
    axios.post.mockResolvedValue({ data: {} });
    _clearTodaySummaryCache();
  });

  it('fetches today-summary exactly once, with tz, once the restaurant context resolves', async () => {
    const { rerender } = render(
      <MemoryRouter>
        <Dashboard />
      </MemoryRouter>,
    );

    // Restaurant context still loading (mirrors OwnerLayout's in-flight
    // /restaurants/me) — neither card should have a final-params request yet.
    mockRestaurant = { _id: 'r1', settings: { timezone: 'Asia/Kolkata' } };
    rerender(
      <MemoryRouter>
        <Dashboard />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(summaryCalls().length).toBeGreaterThan(0);
    });
    // Give any second, differently-keyed call a chance to land before asserting.
    await new Promise((r) => setTimeout(r, 20));

    expect(summaryCalls()).toHaveLength(1);
    expect(summaryCalls()[0][1]).toEqual({ params: { preset: 'today', tz: 'Asia/Kolkata' } });
  });
});
