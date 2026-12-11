import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { MemoryRouter } from 'react-router-dom';

/**
 * The plain board — the one an outlet gets when neither rail nor counter mode is
 * on — had no station picker at all. An outlet that had defined stations could
 * still only ever see the whole kitchen's work on one screen.
 */
vi.mock('../../../api/axiosInstance.js', () => ({
  default: { get: vi.fn(() => Promise.resolve({ data: [] })), patch: vi.fn(), post: vi.fn() },
}));
vi.mock('../../../hooks/useSocket.js', () => ({ useSocket: () => null }));
vi.mock('../../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ user: { restaurantId: 'r1', role: 'owner' } }),
}));

const STATIONS = [
  { name: 'Coffee', courseOrders: [5], chefCount: 1 },
  { name: 'Food', courseOrders: [1, 2], chefCount: 2 },
];
let restaurantValue = {};
vi.mock('../../../context/RestaurantContext.jsx', () => ({
  useRestaurant: () => restaurantValue,
}));

import axios from '../../../api/axiosInstance.js';
import KitchenDisplay from '../KitchenDisplay.jsx';

const renderBoard = () =>
  render(<MemoryRouter><KitchenDisplay /></MemoryRouter>);

/** The params of the most recent orders fetch. */
const lastParams = () => {
  const call = axios.get.mock.calls.filter((c) => String(c[0]).includes('/orders')).at(-1);
  return call?.[1]?.params ?? {};
};

beforeEach(() => {
  vi.clearAllMocks();
  axios.get.mockResolvedValue({ data: [] });
  // Neither rail nor counter — the plain board.
  restaurantValue = { _id: 'r1', segment: 'restro', flags: { kitchenBoardV2: true }, settings: { kitchen: { stations: STATIONS } } };
});

describe('the plain board gets a station picker', () => {
  it('offers All plus every defined station', async () => {
    renderBoard();
    await waitFor(() => expect(axios.get).toHaveBeenCalled());
    expect(screen.getByRole('button', { name: 'All' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Coffee' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Food' })).toBeTruthy();
  });

  it('asks the server for the chosen station', async () => {
    renderBoard();
    await waitFor(() => expect(axios.get).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('button', { name: 'Coffee' }));
    await waitFor(() => expect(lastParams().station).toBe('Coffee'));
  });

  it('sends no station for All, so the default board is unchanged', async () => {
    renderBoard();
    await waitFor(() => expect(axios.get).toHaveBeenCalled());
    expect(lastParams().station).toBeUndefined();
  });

  it('goes back to the whole kitchen when All is picked again', async () => {
    renderBoard();
    await waitFor(() => expect(axios.get).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('button', { name: 'Coffee' }));
    await waitFor(() => expect(lastParams().station).toBe('Coffee'));
    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    await waitFor(() => expect(lastParams().station).toBeUndefined());
  });

  it('shows no picker without the flag — a store that was never piloted', async () => {
    restaurantValue = { _id: 'r1', segment: 'restro', flags: {}, settings: { kitchen: { stations: STATIONS } } };
    renderBoard();
    await waitFor(() => expect(axios.get).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: 'Coffee' })).toBeNull();
  });

  it('shows no picker at all when the outlet has no stations', async () => {
    // A shop that never defined stations must see exactly what it saw before.
    restaurantValue = { _id: 'r1', segment: 'restro', flags: { kitchenBoardV2: true }, settings: { kitchen: {} } };
    renderBoard();
    await waitFor(() => expect(axios.get).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: 'Coffee' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'All' })).toBeNull();
  });
});

describe('BUG-003: per-item kitchen notes on the plain board', () => {
  it('shows an item\'s instructions under it, same as it prints on the KOT', async () => {
    axios.get.mockResolvedValue({
      data: [{
        _id: 'o1', orderNumber: 'ORD-0001', status: 'received', orderType: 'counter',
        createdAt: new Date().toISOString(),
        items: [{ name: 'Burger', quantity: 1, instructions: 'no onion' }],
      }],
    });
    renderBoard();
    await waitFor(() => expect(screen.getByText(/burger/i)).toBeInTheDocument());
    expect(screen.getByText('no onion')).toBeInTheDocument();
  });

  it('renders nothing extra for an item with no instructions', async () => {
    axios.get.mockResolvedValue({
      data: [{
        _id: 'o2', orderNumber: 'ORD-0002', status: 'received', orderType: 'counter',
        createdAt: new Date().toISOString(),
        items: [{ name: 'Fries', quantity: 1 }],
      }],
    });
    renderBoard();
    await waitFor(() => expect(screen.getByText(/fries/i)).toBeInTheDocument());
    // No stray note text, and no crash rendering an item with the field absent.
    expect(screen.queryByText('no onion')).not.toBeInTheDocument();
  });
});
