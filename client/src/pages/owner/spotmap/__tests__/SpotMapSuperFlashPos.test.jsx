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

  it('mounts SuperFlashHome (not OrderScreen) when punchScreen is super', () => {
    mockPunchScreen = 'super';
    render(<SpotMapPage />);
    fireEvent.click(screen.getByRole('button', { name: /new order/i }));
    // SuperFlashHome's search box; OrderScreen's is "Search items…" — distinct strings.
    expect(screen.getByPlaceholderText(/search menu items/i)).toBeInTheDocument();
    expect(screen.queryByPlaceholderText('Search items…')).not.toBeInTheDocument();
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
