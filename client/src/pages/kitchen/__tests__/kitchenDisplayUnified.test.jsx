import { render, screen, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { MemoryRouter } from 'react-router-dom';

/**
 * flags.unifiedKds swaps in the one unified board for every store, replacing
 * the rail / cafe / plain boards below. Copies the mocking setup
 * `kitchenDisplayOff.test.jsx`'s siblings use (axiosInstance / useSocket /
 * authStore / RestaurantContext), but drives the real cloud path (hub off) so
 * both the flag-on and flag-off branches of KitchenDisplay get exercised.
 */
vi.mock('../../../hooks/useSocket.js', () => ({ useSocket: () => null }));
vi.mock('../../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ user: { restaurantId: 'r1', role: 'owner' } }),
}));

let restaurantValue = {};
vi.mock('../../../context/RestaurantContext.jsx', () => ({
  useRestaurant: () => restaurantValue,
}));

const CAFE_SINGLE = {
  orderId: 'o1',
  order: { _id: 'o1', orderNumber: 'ORD-1', status: 'received', createdAt: new Date().toISOString(), items: [] },
  items: [{ name: 'Cappuccino', quantity: 1, menuItemId: 'mi-1' }],
  madeItems: [],
};

vi.mock('../../../api/axiosInstance.js', () => ({
  default: {
    get: vi.fn((url) => {
      if (String(url).includes('/orders')) {
        return Promise.resolve({ data: { orders: [], batches: [], singles: [CAFE_SINGLE], queued: [], doneToday: 0 } });
      }
      return Promise.resolve({ data: [] }); // riders
    }),
    patch: vi.fn(),
    post: vi.fn(),
  },
}));

import axios from '../../../api/axiosInstance.js';
import KitchenDisplay from '../KitchenDisplay.jsx';

const renderBoard = () => render(<MemoryRouter><KitchenDisplay /></MemoryRouter>);

beforeEach(() => vi.clearAllMocks());

describe('KitchenDisplay — flags.unifiedKds', () => {
  // Fix round 1 item 9: an empty board can't tell "the unified board rendered"
  // apart from "nothing rendered at all" — a real order with a real card is
  // the only way to prove the swap actually happened, not just its empty state.
  const UNIFIED_ORDER = {
    _id: 'o1', orderNumber: 'ORD-1', tokenNumber: 1, status: 'received', orderType: 'counter',
    createdAt: new Date().toISOString(),
    items: [{ name: 'Cappuccino', quantity: 1, preparedQty: 0, menuItemId: 'mi-1' }],
  };

  it('flag on: renders the unified board with a real ticket, not the cafe "MAKE NOW" board', async () => {
    restaurantValue = { _id: 'r1', segment: 'cafe', flags: { unifiedKds: true }, settings: {} };
    axios.get.mockImplementation((url) => {
      if (String(url).includes('/orders')) {
        return Promise.resolve({ data: { orders: [UNIFIED_ORDER], batches: [], singles: [CAFE_SINGLE], queued: [], doneToday: 0 } });
      }
      return Promise.resolve({ data: [] });
    });
    renderBoard();
    await waitFor(() => expect(screen.getByTestId('kds-card-o1')).toBeInTheDocument());
    expect(screen.getByText('Cappuccino')).toBeInTheDocument();
    expect(screen.queryByText(/nothing to make/i)).toBeNull();
    expect(screen.queryByRole('heading', { name: /make now/i })).toBeNull();
  });

  it('flag on: the board gets a definite height (window bottom minus its top) and hides overflow — the page never scrolls', async () => {
    restaurantValue = { _id: 'r1', segment: 'cafe', flags: { unifiedKds: true }, settings: {} };
    axios.get.mockImplementation((url) => {
      if (String(url).includes('/orders')) {
        return Promise.resolve({ data: { orders: [UNIFIED_ORDER], batches: [], singles: [], queued: [], doneToday: 0 } });
      }
      return Promise.resolve({ data: [] });
    });
    renderBoard();
    await waitFor(() => expect(screen.getByTestId('kds-card-o1')).toBeInTheDocument());
    const fit = screen.getByTestId('kds-unified-fit');
    expect(fit.style.height).toBe(`${window.innerHeight}px`);
    expect(fit.className).toMatch(/overflow-hidden/);
  });

  it('flag on, no open orders: shows the unified board\'s own empty state, not the cafe board', async () => {
    restaurantValue = { _id: 'r1', segment: 'cafe', flags: { unifiedKds: true }, settings: {} };
    axios.get.mockImplementation((url) => {
      if (String(url).includes('/orders')) {
        return Promise.resolve({ data: { orders: [], batches: [], singles: [CAFE_SINGLE], queued: [], doneToday: 0 } });
      }
      return Promise.resolve({ data: [] });
    });
    renderBoard();
    await waitFor(() => expect(screen.getByText(/nothing to make/i)).toBeInTheDocument());
    expect(screen.queryByRole('heading', { name: /make now/i })).toBeNull();
  });

  it('flag on: the sound-alert prompt sits in the page above the cards, never floating over a ticket', async () => {
    try { localStorage.removeItem('rb_audio_unlocked'); } catch { /* ignore */ }
    restaurantValue = { _id: 'r1', segment: 'cafe', flags: { unifiedKds: true }, settings: {} };
    axios.get.mockImplementation((url) => (String(url).includes('/orders')
      ? Promise.resolve({ data: { orders: [] } })
      : Promise.resolve({ data: [] })));
    const { container } = renderBoard();
    await waitFor(() => expect(screen.getByTestId('audio-unlock-inline')).toBeInTheDocument());
    expect(container.querySelector('.fixed.bottom-4.right-4')).toBeNull();
  });

  it('flag off: the cafe board still renders exactly as before', async () => {
    restaurantValue = { _id: 'r1', segment: 'cafe', flags: { unifiedKds: false }, settings: {} };
    axios.get.mockImplementation((url) => {
      if (String(url).includes('/orders')) {
        return Promise.resolve({ data: { orders: [], batches: [], singles: [CAFE_SINGLE], queued: [], doneToday: 0 } });
      }
      return Promise.resolve({ data: [] });
    });
    renderBoard();
    await waitFor(() => expect(screen.getByRole('heading', { name: /make now/i })).toBeInTheDocument());
  });
});
