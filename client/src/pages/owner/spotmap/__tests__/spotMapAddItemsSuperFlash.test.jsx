/**
 * Important #4 (final-review-findings.md): "+ Add items" on an open token must
 * ALWAYS land on OrderScreen — even when the store has `punchScreen: 'super'`
 * turned on. SuperFlashScreen always POSTs /orders/manual (never
 * /orders/:id/round), so routing a continueOrderId target there would punch a
 * SECOND token and take payment again for a tab that's still open. Mirrors
 * addItemsWiring.test.jsx's harness, but with Super Flash POS enabled.
 */
import { render, screen, waitFor } from '@testing-library/react';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import userEvent from '@testing-library/user-event';

vi.mock('react-router-dom', async (orig) => {
  const actual = await orig();
  return { ...actual, useSearchParams: () => [new URLSearchParams(), vi.fn()] };
});

vi.mock('../../../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ user: { restaurantId: 'r1' } }),
}));

vi.mock('../../../../context/RestaurantContext.jsx', () => ({
  useRestaurant: () => ({
    settings: {
      fastPos: { punchScreen: 'super' },
      categoryColors: {},
      discounts: [],
      charges: [],
      fastOrderMode: 'takeaway',
    },
    paymentConfig: { upiId: null },
    flags: {},
  }),
}));

vi.mock('../useSpotMapData.js', async (orig) => {
  const actual = await orig();
  return {
    ...actual,
    useSpotMapData: () => ({
      tables: [{ tableId: 't1', tableNumber: 1, status: 'free' }],
      menu: [],
      favorites: [],
      loading: false,
      refresh: vi.fn(),
    }),
  };
});

const OPEN_TOKEN = {
  _id: 'order-1',
  tokenNumber: 7,
  orderNumber: 'ORD-0007',
  orderType: 'counter',
  isTakeaway: true,
  status: 'received',
  total: 240,
  createdAt: new Date().toISOString(),
  items: [{ _id: 'i1', name: 'Veg Sandwich', quantity: 2, price: 80 }],
  payment: { status: 'pending' },
};

vi.mock('../../../../api/axiosInstance.js', () => ({
  default: {
    get: vi.fn(() => Promise.resolve({ data: [OPEN_TOKEN] })),
    post: vi.fn(() => Promise.resolve({ data: {} })),
    patch: vi.fn(() => Promise.resolve({ data: {} })),
  },
}));

// Capture what OrderScreen is actually handed, and whether SuperFlashScreen
// ever mounts at all — the wrong outcome for a continueOrderId target.
const seenTargets = [];
vi.mock('../OrderScreen.jsx', () => ({
  default: (props) => {
    seenTargets.push(props.target);
    return <div data-testid="order-screen">order screen</div>;
  },
}));
let superFlashMounted = false;
vi.mock('../SuperFlashScreen.jsx', () => ({
  default: () => {
    superFlashMounted = true;
    return <div data-testid="super-flash-screen">super flash screen</div>;
  },
}));

vi.mock('../SettleSheet.jsx', () => ({
  default: () => <div data-testid="settle-sheet">settle sheet</div>,
}));

import SpotMapPage from '../SpotMapPage.jsx';

const buttons = () => [...document.querySelectorAll('button')];
const byText = (re) => buttons().find((b) => re.test((b.textContent || '').trim()));
const byExactText = (t) => buttons().find((b) => (b.textContent || '').trim() === t);

beforeEach(() => {
  seenTargets.length = 0;
  superFlashMounted = false;
});

describe('add-items wiring — Super Flash POS punch screen enabled', () => {
  it('a NEW order (no continueOrderId) mounts SuperFlashScreen, not OrderScreen', async () => {
    const user = userEvent.setup();
    render(<SpotMapPage />);

    await waitFor(() => expect(byText(/New order/i)).toBeTruthy());
    await user.click(byText(/New order/i));

    await waitFor(() => expect(screen.getByTestId('super-flash-screen')).toBeInTheDocument());
    expect(screen.queryByTestId('order-screen')).not.toBeInTheDocument();
  });

  it('"+ Add items" on an open token routes to OrderScreen with continueOrderId, never SuperFlashScreen', async () => {
    const user = userEvent.setup();
    render(<SpotMapPage />);

    await waitFor(() => expect(byText(/Walk-in/)).toBeTruthy());
    await user.click(byText(/Walk-in/));
    await waitFor(() => expect(byExactText('+ Add items')).toBeTruthy());
    await user.click(byExactText('+ Add items'));

    await waitFor(() => expect(screen.getByTestId('order-screen')).toBeInTheDocument());
    expect(seenTargets.at(-1)?.continueOrderId).toBe('order-1');
    expect(superFlashMounted).toBe(false);
    expect(screen.queryByTestId('super-flash-screen')).not.toBeInTheDocument();
  });
});
