/**
 * Important #4 (final-review-findings.md) + the follow-up product decision:
 * "+ Add items" on an open token must never reach Super Flash POS's punch
 * (it always POSTs /orders/manual, never /orders/:id/round — routing a
 * continueOrderId target there would punch a SECOND token and take payment
 * again for a tab that's still open).
 *
 * Originally fixed defensively (`punchScreen === 'super' && !ordering.continueOrderId`
 * routed such a target to OrderScreen instead). After seeing Super Flash POS live,
 * the product decision changed to something stronger: Super Flash POS IS the whole
 * takeaway screen now — no token-lane home (FlashHome) to land on first, so there
 * is no "Walk-in" tile and no TokenTabSheet "+ Add items" button to ever set
 * `ordering.continueOrderId` in the first place. The bug class is now
 * structurally unreachable rather than merely guarded against.
 */
import { render, screen, waitFor } from '@testing-library/react';
import { describe, it, expect, beforeEach, vi } from 'vitest';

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

// An open token exists — under the standard punch screen this would show a
// "Walk-in" tile on FlashHome that opens TokenTabSheet's "+ Add items". Under
// Super Flash POS, FlashHome never mounts, so neither should ever appear.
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

beforeEach(() => {
  seenTargets.length = 0;
  superFlashMounted = false;
});

describe('Super Flash POS punch screen enabled — the open-token add-round bug is unreachable', () => {
  it('mounts SuperFlashScreen directly, no New order tap, no OrderScreen', async () => {
    render(<SpotMapPage />);
    await waitFor(() => expect(screen.getByTestId('super-flash-screen')).toBeInTheDocument());
    expect(superFlashMounted).toBe(true);
    expect(screen.queryByTestId('order-screen')).not.toBeInTheDocument();
  });

  it('never renders a token-lane tile or "+ Add items" for an existing open token — nothing sets continueOrderId', async () => {
    render(<SpotMapPage />);
    await waitFor(() => expect(screen.getByTestId('super-flash-screen')).toBeInTheDocument());
    // FlashHome (the only place a "Walk-in"/token tile or "+ Add items" button
    // could come from) never mounts under Super Flash POS.
    expect(byText(/Walk-in/)).toBeUndefined();
    expect(byText(/\+\s*Add items/i)).toBeUndefined();
    expect(screen.queryByTestId('order-screen')).not.toBeInTheDocument();
    expect(seenTargets).toHaveLength(0);
  });
});
