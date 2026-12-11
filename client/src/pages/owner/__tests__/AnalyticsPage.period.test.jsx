/**
 * Analytics opens on TODAY, and switching period never leaves the previous
 * period's numbers on screen.
 *
 * Both reported live: the page landed on the month, so every visit began with a
 * period switch; and on switching, the old figures sat under the new heading
 * until a manual refresh. The second was not a caching bug — `loading` (which
 * gates the skeleton) was raised only AFTER the /restaurants/me round-trip, so
 * there was a window with new label, old numbers, and nothing to say so.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';

const RID = 'r1';

vi.mock('../../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ user: { restaurantId: RID, role: 'owner' } }),
}));

/** Resolvers we can hold open, to inspect what the page shows mid-flight. */
let meGate;
const calls = [];
vi.mock('../../../api/axiosInstance.js', () => ({
  default: {
    get: (url, cfg) => {
      calls.push({ url, params: cfg?.params });
      if (url === '/restaurants/me') {
        return meGate ? meGate.then(() => ({ data: restaurantDoc })) : Promise.resolve({ data: restaurantDoc });
      }
      if (url.includes('/analytics/overview')) {
        return Promise.resolve({ data: { revenue: { value: 111 }, orders: { value: 1 }, series: [] } });
      }
      if (url.includes('/analytics/dishes')) return Promise.resolve({ data: { dishes: [], movers: null } });
      return Promise.resolve({ data: null });
    },
  },
}));

const restaurantDoc = {
  _id: RID, name: 'Test', segment: 'restro',
  plan: { tier: 'growth', isActive: true },
  settings: { timezone: 'Asia/Kolkata' },
};

let AnalyticsPage;
beforeEach(async () => {
  calls.length = 0;
  meGate = null;
  vi.resetModules();
  ({ default: AnalyticsPage } = await import('../AnalyticsPage.jsx'));
});

/** The date range the page actually asked the API for. */
const overviewParams = () => calls.find((c) => c.url.includes('/analytics/overview'))?.params;

describe('AnalyticsPage — period handling', () => {
  it('opens on TODAY, not the month', async () => {
    render(<AnalyticsPage />);
    await waitFor(() => expect(overviewParams()).toBeTruthy());
    const { from, to } = overviewParams();
    expect(from).toBe(to); // a single day, not a month-to-date range
  });

  it('the day it opens on is today', async () => {
    render(<AnalyticsPage />);
    await waitFor(() => expect(overviewParams()).toBeTruthy());
    const todayYmd = new Date().toISOString().slice(0, 10);
    // Business day can differ from the UTC calendar date by at most a day.
    const asked = overviewParams().from;
    const drift = Math.abs(Date.parse(`${asked}T00:00:00Z`) - Date.parse(`${todayYmd}T00:00:00Z`));
    expect(drift).toBeLessThanOrEqual(24 * 3600e3);
  });

  /**
   * The reported bug, and the one that matters. On FIRST load `loading` starts
   * true, so the skeleton shows whatever the code does — a first-load assertion
   * proves nothing. The stale window only opens on a SWITCH, when loading is
   * already false and the previous period's figures are on screen.
   */
  it('switching period replaces the numbers with a skeleton, never leaves the old ones up', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    const user = userEvent.setup();
    const { container } = render(<AnalyticsPage />);

    // Settled on Today, with data rendered.
    await waitFor(() => expect(screen.getByText(/Sales & orders/i)).toBeInTheDocument());
    expect(container.querySelectorAll('.animate-pulse').length).toBe(0);

    // Now hold the next load open at /restaurants/me, exactly where the old code
    // waited before raising `loading`.
    let release;
    meGate = new Promise((r) => { release = r; });

    await user.click(screen.getByRole('button', { name: 'This month' }));

    // Mid-switch: the previous period's sections must be gone. Before the fix
    // they stayed, under the new period's heading, until a manual refresh.
    expect(screen.queryByText(/Sales & orders/i)).not.toBeInTheDocument();
    expect(container.querySelectorAll('.animate-pulse').length).toBeGreaterThan(0);

    release();
    await waitFor(() => expect(screen.getByText(/Sales & orders/i)).toBeInTheDocument());
  });

  it('a superseded response cannot paint over a newer period', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    const user = userEvent.setup();
    render(<AnalyticsPage />);
    await waitFor(() => expect(screen.getByText(/Sales & orders/i)).toBeInTheDocument());

    // Switch to month, holding it open, then switch again to yesterday.
    let releaseMonth;
    meGate = new Promise((r) => { releaseMonth = r; });
    await user.click(screen.getByRole('button', { name: 'This month' }));

    meGate = null; // the second switch resolves straight away
    await user.click(screen.getByRole('button', { name: 'Yesterday' }));
    await waitFor(() => expect(screen.getByText(/Sales & orders/i)).toBeInTheDocument());

    // The stalled month request now lands. It must not overwrite anything.
    releaseMonth();
    await new Promise((r) => setTimeout(r, 20));

    // Yesterday is still the selected period, and the page is not back in a
    // loading state from the superseded run clearing the flag.
    expect(screen.getByRole('button', { name: 'Yesterday' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText(/Sales & orders/i)).toBeInTheDocument();
  });

  it('asks the API for the period it is showing', async () => {
    render(<AnalyticsPage />);
    await waitFor(() => expect(overviewParams()).toBeTruthy());
    // Every analytics call in a single load must share one window — a mismatch
    // is how a label and its numbers drift apart.
    const windows = calls
      .filter((c) => c.params?.from)
      .map((c) => `${c.params.from}..${c.params.to}`);
    expect(new Set(windows).size).toBe(1);
  });
});
