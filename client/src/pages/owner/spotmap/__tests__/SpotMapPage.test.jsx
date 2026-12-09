// client/src/pages/owner/spotmap/__tests__/SpotMapPage.test.jsx
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

// SpotMapPage now uses useSearchParams — provide a no-op stub so the component
// renders without a real Router context in unit tests.
vi.mock('react-router-dom', async (orig) => {
  const actual = await orig();
  return {
    ...actual,
    useSearchParams: () => [new URLSearchParams(), vi.fn()],
  };
});

vi.mock('../../../../store/authStore.js', () => ({ useAuthStore: (sel) => sel({ user: { restaurantId: 'r1' } }) }));
vi.mock('../../../../context/RestaurantContext.jsx', () => ({
  useRestaurant: () => ({
    settings: { fastPos: {}, categoryColors: {}, discounts: [], charges: [], fastOrderMode: 'dine_in', gstRatePercent: 5 },
    paymentConfig: { upiId: null },
  }),
}));
// `useSpotMapDataMock` needs to be reconfigurable per test (a poll tick landing
// while the RunningOrderSheet is open) — vi.hoisted so the vi.mock factory below
// (itself hoisted above these imports) can close over the same vi.fn() instance.
const { useSpotMapDataMock } = vi.hoisted(() => ({ useSpotMapDataMock: vi.fn() }));
vi.mock('../useSpotMapData.js', async (orig) => {
  const actual = await orig();
  return { ...actual, useSpotMapData: useSpotMapDataMock };
});
vi.mock('../../../../api/axiosInstance.js', () => ({
  default: { get: vi.fn(() => Promise.resolve({ data: [] })), post: vi.fn() },
}));

import axios from '../../../../api/axiosInstance.js';
import SpotMapPage from '../SpotMapPage.jsx';

const freeTable = { tables: [{ tableId: 't1', tableNumber: 1, status: 'free' }], menu: [], favorites: [], loading: false, refresh: vi.fn() };

beforeEach(() => {
  useSpotMapDataMock.mockReturnValue(freeTable);
  axios.get.mockReset();
  axios.get.mockResolvedValue({ data: [] });
});

describe('SpotMapPage', () => {
  it('renders the spot grid by default (no Spot/Counter toggle)', async () => {
    render(<SpotMapPage />);
    // No Counter mode toggle button
    expect(screen.queryByRole('button', { name: /counter/i })).toBeNull();
    // Spot tile renders
    await waitFor(() => expect(screen.getByText('1')).toBeInTheDocument());
    // Add spot button present
    expect(screen.getByRole('button', { name: /add spot/i })).toBeInTheDocument();
    // Parked button present
    expect(screen.getByRole('button', { name: /parked/i })).toBeInTheDocument();
  });

  it('locks body scroll while mounted and restores it on unmount', async () => {
    document.body.style.overflow = '';
    const { unmount } = render(<SpotMapPage />);
    await waitFor(() => expect(screen.getByText('1')).toBeInTheDocument());
    expect(document.body.style.overflow).toBe('hidden');
    unmount();
    expect(document.body.style.overflow).toBe('');
  });

  it('a poll landing while the running sheet is open moves the total, not just the round-off', async () => {
    // Tap-time: this table's own total is small (887, matching the live bug report).
    const occupied = { tableId: 't1', tableNumber: 1, status: 'occupied', runningTotal: 887, mergedWith: [] };
    useSpotMapDataMock.mockReturnValue({ ...freeTable, tables: [occupied] });
    axios.get.mockImplementation((url) => {
      if (url.includes('/bill')) {
        return Promise.resolve({
          data: {
            orders: [{
              _id: 'o1',
              items: [{ _id: 'i1', name: 'Thali', menuItemId: 'm1', quantity: 1, price: 6822 }],
            }],
          },
        });
      }
      return Promise.resolve({ data: [] });
    });

    const { rerender } = render(<SpotMapPage />);
    // Desktop and mobile grids both render in jsdom (no real viewport to hide
    // one), and a status-filter tab badge can ALSO read "1" — exclude both the
    // tab and pick the first genuine tile number.
    const clickTile = () => {
      const el = screen.getAllByText('1').find((e) => !e.closest('[role="tab"]'));
      fireEvent.click(el);
    };
    await waitFor(() => expect(screen.getAllByText('1').some((e) => !e.closest('[role="tab"]'))).toBe(true));
    clickTile();

    // Items arrive (subtotal ₹6822) while runningTotal is still the stale ₹887 —
    // before the fix this rendered a "Round off" of roughly -6276. Scoped to the
    // "Total" row specifically — the spot tile behind the sheet shows its own
    // (also-stale) ₹887 label, so an unscoped query would be ambiguous. The item
    // row itself reads "1 × Thali" as three sibling text nodes in one span, so
    // an exact match on "Thali" alone needs a substring matcher.
    await waitFor(() => expect(screen.getByText(/Thali/)).toBeInTheDocument());
    const totalRow = () => screen.getByText('Total').closest('div');
    await waitFor(() => expect(within(totalRow()).getByText('₹887')).toBeInTheDocument());

    // A poll tick lands: another device merged more onto this table, moving the
    // real total to ₹7163 (₹6822 + 5% GST). The sheet's own `sheet` state is
    // untouched (still the stale tap-time snapshot) — only the hook's `tables`
    // moved, exactly like the real 15s poll while the sheet sits open.
    useSpotMapDataMock.mockReturnValue({ ...freeTable, tables: [{ ...occupied, runningTotal: 7163 }] });
    rerender(<SpotMapPage />);

    await waitFor(() => expect(within(totalRow()).getByText('₹7163')).toBeInTheDocument());
    // No more nonsense "Round off" swallowing a ₹6276 gap between a stale total
    // and live items — the two now agree, so the tiny real round-off (if any)
    // is all that could show.
    expect(screen.queryByText(/-6276/)).toBeNull();
    expect(within(totalRow()).queryByText('₹887')).toBeNull();
  });
});
