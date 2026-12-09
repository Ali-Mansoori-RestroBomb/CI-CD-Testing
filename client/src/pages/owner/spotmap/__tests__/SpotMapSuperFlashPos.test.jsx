import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('react-router-dom', async (orig) => {
  const actual = await orig();
  return { ...actual, useSearchParams: () => [new URLSearchParams(), vi.fn()] };
});

vi.mock('../../../../api/axiosInstance.js', () => ({
  default: {
    get: vi.fn(() => Promise.resolve({ data: [] })),
    post: vi.fn(() => Promise.resolve({ data: {} })),
  },
}));

vi.mock('../../../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ user: { restaurantId: 'r1' } }),
}));

let mockPunchScreen = 'standard';

vi.mock('../../../../context/RestaurantContext.jsx', () => ({
  useRestaurant: () => ({
    settings: {
      fastPos: { captureCustomer: true, punchScreen: mockPunchScreen },
      categoryColors: {},
      discounts: [],
      charges: [],
      fastOrderMode: 'takeaway',
    },
    paymentConfig: { upiId: null },
  }),
  // OrderScreen.jsx calls useRefetchRestaurant() (category-order save) — not in the
  // brief's original scaffolding, but required for the standard-branch render to
  // mount at all now that OrderScreen has grown this dependency since the brief
  // was written (same class of drift Task 5 found in Task 4's component).
  useRefetchRestaurant: () => vi.fn(),
}));

vi.mock('../useParkedCarts.js', () => ({
  useParkedCarts: vi.fn(() => ({ parked: [], park: vi.fn(), resume: vi.fn(), remove: vi.fn() })),
}));

vi.mock('../useSpotMapData.js', async (orig) => {
  const actual = await orig();
  return {
    ...actual,
    useSpotMapData: vi.fn(() => ({
      tables: [],
      menu: [{ _id: 'm1', name: 'Cold Coffee', price: 120, category: 'Beverages', isAvailable: true }],
      favorites: [],
      loading: false,
      refresh: vi.fn(),
    })),
  };
});

vi.mock('../PendingApprovalBar.jsx', () => ({ default: () => null }));

import SpotMapPage from '../SpotMapPage.jsx';

describe('SpotMapPage — Super Flash POS punch screen selection', () => {
  beforeEach(() => { vi.clearAllMocks(); mockPunchScreen = 'standard'; });

  // Super Flash POS IS the takeaway screen now (product decision after seeing
  // it live: no token-lane home to land on first, no "New order" tap needed
  // to reach it — direct to the ordering grid, mirroring QsrPosPage's
  // single-screen shape rather than FlashHome's multi-lane one).
  it('mounts SuperFlashHome directly on render — no New order tap needed', () => {
    mockPunchScreen = 'super';
    render(<SpotMapPage />);
    // SuperFlashHome's search box; OrderScreen's is "Search items…" — distinct strings.
    expect(screen.getByPlaceholderText(/search menu items/i)).toBeInTheDocument();
    expect(screen.queryByPlaceholderText('Search items…')).not.toBeInTheDocument();
  });

  it('shows no "New order" button and no token-lane home when punchScreen is super', () => {
    mockPunchScreen = 'super';
    render(<SpotMapPage />);
    expect(screen.queryByRole('button', { name: /new order/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /walk-in/i })).not.toBeInTheDocument();
  });

  // The spot-grid home's own "Full screen" button (SpotMapPage.jsx:~784) only
  // ever renders on the dine-in/'both' fallback branch — Super Flash POS
  // returns early before reaching it, so it needs its own entry point
  // (carried on SuperFlashScreen itself) or a counter running it would have
  // no way into the chrome-free /pos kiosk shell at all.
  it('offers a Full screen entry point on the direct Super Flash POS screen', () => {
    mockPunchScreen = 'super';
    render(<SpotMapPage />);
    expect(screen.getByRole('button', { name: /full screen/i })).toBeInTheDocument();
  });

  it('mounts OrderScreen (standard) when punchScreen is standard', () => {
    mockPunchScreen = 'standard';
    render(<SpotMapPage />);
    fireEvent.click(screen.getByRole('button', { name: /new order/i }));
    expect(screen.getByPlaceholderText('Search items…')).toBeInTheDocument();
    expect(screen.queryByPlaceholderText(/search menu items/i)).not.toBeInTheDocument();
  });

  it('mounts OrderScreen when punchScreen is unset (undefined defaults to standard)', () => {
    mockPunchScreen = undefined;
    render(<SpotMapPage />);
    fireEvent.click(screen.getByRole('button', { name: /new order/i }));
    expect(screen.getByPlaceholderText('Search items…')).toBeInTheDocument();
  });
});
