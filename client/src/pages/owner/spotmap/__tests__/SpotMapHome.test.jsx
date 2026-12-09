// SpotMapHome.test.jsx — E7 TDD
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

// SpotMapPage now uses useSearchParams — stub it so this file renders without
// a real Router context (the feature is exercised in SpotMapPage.test.jsx).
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
const OCCUPIED_TABLES = [
  { tableId: 't2', tableNumber: 7, status: 'open', runningTotal: 250, orderId: 'ord1' },
];

// Mutable mock for parked carts
let mockParked = [];
let mockResumeFn = vi.fn((id) => {
  const entry = mockParked.find((p) => p.id === id);
  mockParked = mockParked.filter((p) => p.id !== id);
  return entry?.cart;
});

vi.mock('../useParkedCarts.js', () => ({
  useParkedCarts: vi.fn(() => ({
    parked: mockParked,
    park: vi.fn((cart) => {
      mockParked = [...mockParked, { id: 'pk1', cart, at: new Date().toISOString() }];
    }),
    resume: mockResumeFn,
    remove: vi.fn(),
  })),
}));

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

// Stub PendingApprovalBar so it doesn't fire extra axios.get calls that
// would consume mockResolvedValueOnce slots meant for other endpoints.
vi.mock('../PendingApprovalBar.jsx', () => ({
  default: () => null,
}));

import axios from '../../../../api/axiosInstance.js';
import SpotMapPage from '../SpotMapPage.jsx';
import { useSpotMapData } from '../useSpotMapData.js';
import { useParkedCarts } from '../useParkedCarts.js';

describe('SpotMapHome (E7)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFastOrderMode = 'dine_in';
    mockParked = [];
    mockResumeFn = vi.fn((id) => {
      const entry = mockParked.find((p) => p.id === id);
      mockParked = mockParked.filter((p) => p.id !== id);
      return entry?.cart;
    });
    useSpotMapData.mockReturnValue({
      tables: FREE_TABLES,
      menu: [],
      favorites: [],
      loading: false,
      refresh: vi.fn(),
    });
    useParkedCarts.mockReturnValue({
      parked: mockParked,
      park: vi.fn(),
      resume: mockResumeFn,
      remove: vi.fn(),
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

  it('Resume restores the parked cart into OrderScreen', async () => {
    // Set up a parked cart entry with one item
    const parkedCart = [{ menuItemId: 'm1', name: 'Masala Chai', price: 30, quantity: 2 }];
    const parkedEntry = { id: 'pk1', cart: parkedCart, at: new Date().toISOString() };
    mockParked = [parkedEntry];

    const resumeSpy = vi.fn((_id) => parkedCart);
    useParkedCarts.mockReturnValue({
      parked: [parkedEntry],
      park: vi.fn(),
      resume: resumeSpy,
      remove: vi.fn(),
    });

    render(<SpotMapPage />);

    // Open parked tray
    fireEvent.click(screen.getByRole('button', { name: /parked/i }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /resume/i })).toBeInTheDocument()
    );

    // Click Resume
    fireEvent.click(screen.getByRole('button', { name: /resume/i }));

    // OrderScreen should open and show the parked item name
    await waitFor(() =>
      expect(screen.getByText('Masala Chai')).toBeInTheDocument()
    );
    expect(resumeSpy).toHaveBeenCalledWith('pk1');
  });

  it('tapping an occupied spot fetches the bill and RunningOrderSheet shows item names', async () => {
    useSpotMapData.mockReturnValue({
      tables: OCCUPIED_TABLES,
      menu: [],
      favorites: [],
      loading: false,
      refresh: vi.fn(),
    });

    // Mock GET /bill to return orders with items
    axios.get.mockResolvedValueOnce({
      data: {
        grandTotal: 250,
        orders: [
          {
            items: [
              { name: 'Vada Pav', quantity: 2, price: 40 },
              { name: 'Filter Coffee', quantity: 1, price: 50 },
            ],
          },
        ],
      },
    });

    render(<SpotMapPage />);

    // Tap the occupied spot tile (tableNumber=7)
    fireEvent.click(screen.getByText('7'));

    // RunningOrderSheet should appear with item names after the bill fetch resolves
    await waitFor(() =>
      expect(screen.getByText(/Vada Pav/i)).toBeInTheDocument()
    );
    expect(screen.getByText(/Filter Coffee/i)).toBeInTheDocument();
    expect(axios.get).toHaveBeenCalledWith(
      expect.stringContaining('/tables/t2/bill')
    );
  });

  it('RunningOrderSheet shows Transfer button for free tables', async () => {
    const freeTable = { tableId: 'tFree', tableNumber: 2, status: 'free' };
    const occupiedTable = { tableId: 'tOcc', tableNumber: 7, status: 'open', runningTotal: 250, orderId: 'ord1' };
    useSpotMapData.mockReturnValue({
      tables: [freeTable, occupiedTable],
      menu: [],
      favorites: [],
      loading: false,
      refresh: vi.fn(),
    });

    axios.get.mockResolvedValueOnce({
      data: { grandTotal: 250, orders: [] },
    });

    render(<SpotMapPage />);
    fireEvent.click(screen.getByText('7')); // tap occupied spot

    await waitFor(() =>
      expect(screen.getByRole('button', { name: /transfer/i })).toBeInTheDocument()
    );
  });

  it('Transfer picker lists only free tables (not current)', async () => {
    const freeTable = { tableId: 'tFree', tableNumber: 2, status: 'free' };
    const occupiedTable = { tableId: 'tOcc', tableNumber: 7, status: 'open', runningTotal: 250, orderId: 'ord1' };
    useSpotMapData.mockReturnValue({
      tables: [freeTable, occupiedTable],
      menu: [],
      favorites: [],
      loading: false,
      refresh: vi.fn(),
    });

    axios.get.mockResolvedValueOnce({
      data: { grandTotal: 250, orders: [] },
    });

    render(<SpotMapPage />);
    fireEvent.click(screen.getByText('7'));

    await waitFor(() =>
      expect(screen.getByRole('button', { name: /transfer/i })).toBeInTheDocument()
    );

    fireEvent.click(screen.getByRole('button', { name: /transfer/i }));

    await waitFor(() =>
      expect(screen.getByRole('listbox', { name: /free tables/i })).toBeInTheDocument()
    );

    // Free table T2 is listed
    expect(screen.getByText(/T2/)).toBeInTheDocument();
    // Occupied table T7 (the current one) is NOT in the picker
    const listbox = screen.getByRole('listbox', { name: /free tables/i });
    expect(listbox.textContent).not.toMatch(/T7/);
  });

  it('Transfer picker POSTs to transfer-session endpoint with targetTableId', async () => {
    const freeTable = { tableId: 'tFree', tableNumber: 2, status: 'free' };
    const occupiedTable = { tableId: 'tOcc', tableNumber: 7, status: 'open', runningTotal: 250, orderId: 'ord1' };
    useSpotMapData.mockReturnValue({
      tables: [freeTable, occupiedTable],
      menu: [],
      favorites: [],
      loading: false,
      refresh: vi.fn(),
    });

    axios.get.mockResolvedValueOnce({ data: { grandTotal: 250, orders: [] } });
    axios.post.mockResolvedValueOnce({ data: { ok: true, movedOrders: 1 } });

    render(<SpotMapPage />);
    fireEvent.click(screen.getByText('7'));

    await waitFor(() =>
      expect(screen.getByRole('button', { name: /transfer/i })).toBeInTheDocument()
    );

    fireEvent.click(screen.getByRole('button', { name: /transfer/i }));

    await waitFor(() =>
      expect(screen.getByRole('listbox', { name: /free tables/i })).toBeInTheDocument()
    );

    // Select free table
    fireEvent.click(screen.getByText(/T2/));

    // Confirm
    fireEvent.click(screen.getByRole('button', { name: /confirm transfer/i }));

    await waitFor(() =>
      expect(axios.post).toHaveBeenCalledWith(
        expect.stringContaining('/tables/tOcc/transfer-session'),
        { targetTableId: 'tFree' }
      )
    );
  });
});
