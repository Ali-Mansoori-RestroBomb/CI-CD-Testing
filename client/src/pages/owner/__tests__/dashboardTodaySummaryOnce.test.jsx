/**
 * Fix round 1 regression test (Task 5): a fresh dashboard load must fire
 * `/orders/today-summary` exactly once, not twice.
 *
 * Before the fix, Dashboard rendered NetTodayCard + TodayReportCard while
 * `useRestaurant()` was still null (OwnerLayout's own /restaurants/me fetch
 * hadn't resolved yet). Both cards fired `{ preset: 'today' }` (no tz) —
 * shared, 1 call — then re-fired with `{ preset: 'today', tz }` once the
 * restaurant arrived, a different cache key, so a 2nd call. The fix holds
 * both cards back until the restaurant is known, so their first request
 * already carries the final params.
 */
import { render, waitFor } from '@testing-library/react';
import { vi, describe, it, expect, beforeEach } from 'vitest';

vi.mock('../../../api/axiosInstance.js', () => ({ default: { get: vi.fn() } }));
import axios from '../../../api/axiosInstance.js';
import { _clearTodaySummaryCache } from '../../../api/todayReport.js';

vi.mock('../../../api/expenses.js', () => ({
  expensesSummary: vi.fn(() => Promise.resolve({ data: { byType: { expense: { total: 0 } } } })),
}));

let mockRestaurant = null;
vi.mock('../../../context/RestaurantContext.jsx', () => ({
  useRestaurant: () => mockRestaurant,
}));

import NetTodayCard from '../../../components/owner/NetTodayCard.jsx';
import TodayReportCard from '../../../components/owner/TodayReportCard.jsx';
import { useRestaurant } from '../../../context/RestaurantContext.jsx';

// Mirrors the "Today's report" block Dashboard.jsx composes (Dashboard.jsx
// itself also wires up socket/auth/aggregator state that's out of scope here).
function DashboardTodayCards({ restaurantId }) {
  const restaurant = useRestaurant();
  return (
    <>
      <NetTodayCard restaurantId={restaurantId} />
      <TodayReportCard
        restaurantId={restaurant ? restaurantId : undefined}
        segment={restaurant?.segment}
        timezone={restaurant?.settings?.timezone}
      />
    </>
  );
}

function summaryCalls() {
  return axios.get.mock.calls.filter(([url]) => url.includes('today-summary'));
}

describe('Dashboard today-summary — single fetch across the restaurant-context load', () => {
  beforeEach(() => {
    mockRestaurant = null;
    axios.get.mockReset();
    axios.get.mockResolvedValue({ data: { totals: { revenue: 0 } } });
    _clearTodaySummaryCache();
  });

  it('fetches today-summary exactly once, with tz, once the restaurant context resolves', async () => {
    const { rerender } = render(<DashboardTodayCards restaurantId="r1" />);

    // Restaurant context still loading (mirrors OwnerLayout's in-flight /restaurants/me).
    mockRestaurant = { settings: { timezone: 'Asia/Kolkata' } };
    rerender(<DashboardTodayCards restaurantId="r1" />);

    await waitFor(() => {
      expect(summaryCalls().length).toBeGreaterThan(0);
    });
    // Give any second, differently-keyed call a chance to land before asserting.
    await new Promise((r) => setTimeout(r, 20));

    expect(summaryCalls()).toHaveLength(1);
    expect(summaryCalls()[0][1]).toEqual({ params: { preset: 'today', tz: 'Asia/Kolkata' } });
  });
});
