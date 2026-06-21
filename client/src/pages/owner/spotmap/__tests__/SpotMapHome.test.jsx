// SpotMapHome.test.jsx — E7 TDD
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../../api/axiosInstance.js', () => ({
  default: {
    get: vi.fn(() => Promise.resolve({ data: [] })),
    post: vi.fn(() => Promise.resolve({ data: {} })),
  },
}));

vi.mock('../../../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ user: { restaurantId: 'r1' } }),
}));

// Mutable so we can change per-test
let mockFastOrderMode = 'dine_in';

vi.mock('../../../../context/RestaurantContext.jsx', () => ({
  useRestaurant: () => ({
    settings: {
      fastPos: { captureCustomer: true },
      categoryColors: {},
      discounts: [],
      charges: [],
      fastOrderMode: mockFastOrderMode,
    },
    paymentConfig: { upiId: null },
  }),
}));

const FREE_TABLES = [{ tableId: 't1', tableNumber: 5, status: 'free' }];

vi.mock('../useSpotMapData.js', async (orig) => {
  const actual = await orig();
  return {
    ...actual,
    useSpotMapData: vi.fn(() => ({
      tables: FREE_TABLES,
      menu: [],
      favorites: [],
      loading: false,
      refresh: vi.fn(),
    })),
  };
});

import axios from '../../../../api/axiosInstance.js';
import SpotMapPage from '../SpotMapPage.jsx';
import { useSpotMapData } from '../useSpotMapData.js';

describe('SpotMapHome (E7)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFastOrderMode = 'dine_in';
    useSpotMapData.mockReturnValue({
      tables: FREE_TABLES,
      menu: [],
      favorites: [],
      loading: false,
      refresh: vi.fn(),
    });
  });

  it('has NO Spot/Counter mode toggle', () => {
    render(<SpotMapPage />);
    expect(screen.queryByRole('button', { name: /counter/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /spot \/ fast order/i })).toBeNull();
  });

  it('has NO TAKEAWAY/TOKENS lane', () => {
    render(<SpotMapPage />);
    expect(screen.queryByText(/TAKEAWAY/i)).toBeNull();
    expect(screen.queryByText(/TOKENS/i)).toBeNull();
  });

  it('shows "Add spot" button', () => {
    render(<SpotMapPage />);
    expect(screen.getByRole('button', { name: /add spot/i })).toBeInTheDocument();
  });

  it('shows "Parked" button', () => {
    render(<SpotMapPage />);
    expect(screen.getByRole('button', { name: /parked/i })).toBeInTheDocument();
  });

  it('clicking a free spot renders OrderScreen (Back button)', async () => {
    render(<SpotMapPage />);
    const tile = screen.getByText('5'); // tableNumber=5
    fireEvent.click(tile);
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /back/i })).toBeInTheDocument()
    );
  });

  it('clicking "Add spot" opens modal with table number input', async () => {
    axios.post.mockResolvedValueOnce({ data: { table: { _id: 'new1', tableNumber: 10 } } });
    render(<SpotMapPage />);
    fireEvent.click(screen.getByRole('button', { name: /add spot/i }));
    await waitFor(() =>
      expect(screen.getByLabelText(/table number/i)).toBeInTheDocument()
    );
    fireEvent.change(screen.getByLabelText(/table number/i), { target: { value: '10' } });
    fireEvent.click(screen.getByRole('button', { name: /^add$/i }));
    await waitFor(() =>
      expect(axios.post).toHaveBeenCalledWith(
        expect.stringContaining('/tables'),
        expect.objectContaining({ tableNumber: '10' })
      )
    );
  });

  it('takeaway mode: no grid (no KEY strip), shows New order button', () => {
    mockFastOrderMode = 'takeaway';
    // Re-mock to return takeaway mode (module-level mock reads mockFastOrderMode at call time)
    render(<SpotMapPage />);
    expect(screen.queryByText(/KEY/i)).toBeNull(); // No colour key = no grid
    expect(screen.getByRole('button', { name: /new order/i })).toBeInTheDocument();
  });
});
