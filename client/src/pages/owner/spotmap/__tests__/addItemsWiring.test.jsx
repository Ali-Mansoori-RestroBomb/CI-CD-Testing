/**
 * The seam between SpotMapPage and OrderScreen for "add items to an open token".
 *
 * TokenTabSheet's "+ Add items" is tested, and OrderScreen's add-round mode is
 * tested — but nothing covered the wire between them. SpotMapPage sets
 * `ordering = { continueOrderId }` and then renders OrderScreen with a target it
 * rebuilds; both branches used to drop `continueOrderId` on the floor, so
 * `isAddRound` stayed false and the punch POSTed /orders/manual. The counter
 * pressed "Add items" on token #7 and got a second token. Both units green, the
 * feature broken — exactly the shape of bug an integration test catches and unit
 * tests cannot.
 */
import { render, screen, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import userEvent from '@testing-library/user-event';

vi.mock('react-router-dom', async (orig) => {
  const actual = await orig();
  return { ...actual, useSearchParams: () => [new URLSearchParams(), vi.fn()] };
});

vi.mock('../../../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ user: { restaurantId: 'r1' } }),
}));

// fastOrderMode 'takeaway' == Flash POS (token lanes, no grid); 'dine_in' == table
// mode, where the same tokens live in the takeaway tray under the floor.
const { getMode, setMode } = vi.hoisted(() => {
  let mode = 'takeaway';
  return { getMode: () => mode, setMode: (m) => { mode = m; } };
});

vi.mock('../../../../context/RestaurantContext.jsx', () => ({
  useRestaurant: () => ({
    settings: { fastPos: {}, categoryColors: {}, discounts: [], charges: [], fastOrderMode: getMode() },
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

// Capture what OrderScreen is actually handed, rather than asserting on a mock call.
const seenTargets = [];
vi.mock('../OrderScreen.jsx', () => ({
  default: (props) => {
    seenTargets.push(props.target);
    return <div data-testid="order-screen">order screen</div>;
  },
}));

// SettleSheet is heavy and irrelevant here; stub it so "settle still works" stays
// observable without dragging in the real bill flow.
vi.mock('../SettleSheet.jsx', () => ({
  default: () => <div data-testid="settle-sheet">settle sheet</div>,
}));

import SpotMapPage from '../SpotMapPage.jsx';

const buttons = () => [...document.querySelectorAll('button')];
const byText = (re) => buttons().find((b) => re.test((b.textContent || '').trim()));
const byExactText = (t) => buttons().find((b) => (b.textContent || '').trim() === t);

async function openTokenTab(user) {
  await waitFor(() => expect(byText(/Walk-in/)).toBeTruthy());
  await user.click(byText(/Walk-in/));
  await waitFor(() => expect(byExactText('+ Add items')).toBeTruthy());
}

beforeEach(() => {
  seenTargets.length = 0;
  setMode('takeaway');
});

describe('add-items wiring — Flash POS (token lanes)', () => {
  it('hands OrderScreen the token being added to', async () => {
    const user = userEvent.setup();
    render(<SpotMapPage />);

    await openTokenTab(user);
    await user.click(byExactText('+ Add items'));

    await waitFor(() => expect(screen.getByTestId('order-screen')).toBeInTheDocument());
    // Without continueOrderId, OrderScreen punches a NEW order instead of a round.
    expect(seenTargets.at(-1)?.continueOrderId).toBe('order-1');
  });

  it('carries the token number through for the "Add to token #7" label', async () => {
    const user = userEvent.setup();
    render(<SpotMapPage />);

    await openTokenTab(user);
    await user.click(byExactText('+ Add items'));

    await waitFor(() => expect(screen.getByTestId('order-screen')).toBeInTheDocument());
    expect(seenTargets.at(-1)?.tokenNumber).toBe(7);
  });

  it('still hands a plain counter target when starting a NEW order', async () => {
    const user = userEvent.setup();
    render(<SpotMapPage />);

    await waitFor(() => expect(byText(/New order/i)).toBeTruthy());
    await user.click(byText(/New order/i));

    await waitFor(() => expect(screen.getByTestId('order-screen')).toBeInTheDocument());
    expect(seenTargets.at(-1)?.continueOrderId).toBeUndefined();
  });
});

describe('add-items wiring — table mode (takeaway tray)', () => {
  beforeEach(() => setMode('dine_in'));

  it('opens the token sheet instead of jumping straight to settle', async () => {
    const user = userEvent.setup();
    render(<SpotMapPage />);

    await waitFor(() => expect(byText(/Walk-in/)).toBeTruthy());
    await user.click(byText(/Walk-in/));

    await waitFor(() => expect(byExactText('+ Add items')).toBeTruthy());
    expect(screen.queryByTestId('settle-sheet')).not.toBeInTheDocument();
  });

  it('hands OrderScreen the token being added to', async () => {
    const user = userEvent.setup();
    render(<SpotMapPage />);

    await openTokenTab(user);
    await user.click(byExactText('+ Add items'));

    await waitFor(() => expect(screen.getByTestId('order-screen')).toBeInTheDocument());
    expect(seenTargets.at(-1)?.continueOrderId).toBe('order-1');
  });

  it('still reaches settle, one tap later', async () => {
    // The tray is a settle queue first — that path must survive the extra sheet.
    const user = userEvent.setup();
    render(<SpotMapPage />);

    await openTokenTab(user);
    // Exact text — the floor's "Bill 0" filter tab also starts with "Bill".
    await user.click(byExactText('Bill & pay'));

    await waitFor(() => expect(screen.getByTestId('settle-sheet')).toBeInTheDocument());
  });
});
