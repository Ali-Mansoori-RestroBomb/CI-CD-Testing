// Takeaway tray placement — flags.spotMapTakeawayBelow.
//
// Take and Treat is table-led: the floor should read first and takeaway sit
// under it. Other outlets are takeaway-led and want the opposite, so the
// position is per-store rather than a hardcoded choice.
import { render, screen, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('react-router-dom', async (orig) => {
  const actual = await orig();
  return { ...actual, useSearchParams: () => [new URLSearchParams(), vi.fn()] };
});

const TAKEAWAY_ORDER = {
  _id: 'o1',
  orderNumber: 'ORD-9001',
  tokenNumber: 4,
  status: 'received',
  orderType: 'counter',
  total: 260,
  createdAt: new Date().toISOString(),
  payment: { status: 'unpaid' },
  items: [{ name: 'Veg Sandwich', quantity: 1, price: 260 }],
};

// The page fetches counter orders via `scope: 'counter'`; every other GET is
// irrelevant here and resolves empty.
vi.mock('../../../../api/axiosInstance.js', () => ({
  default: {
    get: vi.fn((url, cfg) => {
      if (cfg?.params?.scope === 'counter') return Promise.resolve({ data: { orders: [TAKEAWAY_ORDER] } });
      return Promise.resolve({ data: [] });
    }),
    post: vi.fn(() => Promise.resolve({ data: {} })),
  },
}));

vi.mock('../../../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ user: { restaurantId: 'r1', role: 'owner' } }),
}));

let mockFlags = {};
vi.mock('../../../../context/RestaurantContext.jsx', () => ({
  useRestaurant: () => ({
    flags: mockFlags,
    settings: { fastPos: {}, categoryColors: {}, discounts: [], charges: [], fastOrderMode: 'both' },
    paymentConfig: { upiId: null },
  }),
}));

vi.mock('../useSpotMapData.js', async (orig) => {
  const actual = await orig();
  return {
    ...actual,
    useSpotMapData: () => ({
      tables: [{ tableId: 't1', tableNumber: 1, status: 'free' }],
      menu: [], favorites: [], offers: [],
      loading: false,
      refresh: vi.fn(), refreshTables: vi.fn(),
    }),
  };
});

vi.mock('../../../../hooks/useSocket.js', () => ({ useSocket: () => null }));
vi.mock('../useParkedCarts.js', () => ({
  useParkedCarts: () => ({ parked: [], park: vi.fn(), resume: vi.fn(), remove: vi.fn() }),
}));

import SpotMapPage from '../SpotMapPage.jsx';

/**
 * Tray heading vs the floor, compared by real DOM order rather than by class —
 * "below the tables" is a statement about document position, so assert that.
 * Spot tile 1 is the first thing SpotGrid renders.
 */
async function trayIsBelowGrid() {
  const heading = await screen.findByText(/Takeaway · 1/);
  const firstTile = screen.getAllByText('1')[0];
  return !!(heading.compareDocumentPosition(firstTile) & Node.DOCUMENT_POSITION_PRECEDING);
}

describe('takeaway tray placement', () => {
  beforeEach(() => { mockFlags = {}; });

  it('renders the tray ABOVE the floor by default (unchanged for every store)', async () => {
    render(<SpotMapPage />);
    await waitFor(() => expect(screen.getByText(/Takeaway · 1/)).toBeInTheDocument());
    expect(await trayIsBelowGrid()).toBe(false);
  });

  it('renders the tray BELOW the floor when flags.spotMapTakeawayBelow is on', async () => {
    mockFlags = { spotMapTakeawayBelow: true };
    render(<SpotMapPage />);
    await waitFor(() => expect(screen.getByText(/Takeaway · 1/)).toBeInTheDocument());
    expect(await trayIsBelowGrid()).toBe(true);
  });

  it('shows the same card either way — the flag moves it, it does not gate it', async () => {
    mockFlags = { spotMapTakeawayBelow: true };
    render(<SpotMapPage />);
    // The card's affordance is what makes it useful; it must survive the move.
    // The tile now opens the token sheet (add items / void / settle) rather than
    // jumping straight to Settle, so the label reads "Open … — add items or settle".
    await waitFor(() => expect(screen.getByText(/Takeaway · 1/)).toBeInTheDocument());
    expect(screen.getByLabelText(/Open .*(token 4|ORD-9001).*add items or settle/i)).toBeInTheDocument();
  });

  it('renders no tray at all when nothing is waiting, on either setting', async () => {
    mockFlags = { spotMapTakeawayBelow: true };
    const axios = (await import('../../../../api/axiosInstance.js')).default;
    axios.get.mockImplementation(() => Promise.resolve({ data: [] }));
    render(<SpotMapPage />);
    await waitFor(() => expect(screen.getByLabelText(/Add spot/i)).toBeInTheDocument());
    expect(screen.queryByText(/Takeaway · /)).toBeNull();
  });
});
