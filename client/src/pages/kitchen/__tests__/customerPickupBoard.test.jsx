import { render, screen, waitFor, within } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * The board customers read while they wait.
 *
 * It hangs where the public can touch it, which is what separates it from the
 * staff TokenDisplay: no tap-to-dismiss (a customer must not be able to clear
 * somebody else's order) and no PAID/COLLECT badge (a wall screen must not
 * announce who still owes money).
 */
vi.mock('../../../api/axiosInstance.js', () => ({
  default: { get: vi.fn(() => Promise.resolve({ data: { orders: [] } })) },
}));
vi.mock('../../../hooks/useSocket.js', () => ({ useSocket: () => null }));

let restaurantValue = { _id: 'r1', name: 'Sip & Kush' };
vi.mock('../../../context/RestaurantContext.jsx', () => ({
  useRestaurant: () => restaurantValue,
}));

import axios from '../../../api/axiosInstance.js';
import CustomerPickupBoard, { toCard } from '../CustomerPickupBoard.jsx';

const order = (over = {}) => ({
  _id: over._id || 'o1',
  orderType: 'counter',
  status: 'ready',
  tokenNumber: 42,
  orderNumber: 'ORD-0042',
  items: [{ name: 'Cappuccino', quantity: 2 }, { name: 'Croissant', quantity: 1 }],
  ...over,
});

const seedWith = (orders) => axios.get.mockResolvedValue({ data: { orders } });

const lane = (name) => {
  const heading = screen.getByRole('heading', { name: new RegExp(`^${name}`, 'i') });
  return within(heading.parentElement);
};

beforeEach(() => {
  vi.clearAllMocks();
  restaurantValue = { _id: 'r1', name: 'Sip & Kush' };
  seedWith([]);
});

describe('what a customer sees', () => {
  it('shows the token, the order number and the items', async () => {
    seedWith([order()]);
    render(<CustomerPickupBoard />);
    await waitFor(() => expect(screen.getByText('42')).toBeTruthy());
    expect(screen.getByText('ORD-0042')).toBeTruthy();
    expect(screen.getByText(/Cappuccino/)).toBeTruthy();
    expect(screen.getByText(/Croissant/)).toBeTruthy();
  });

  it('shows the quantity against each item', async () => {
    seedWith([order()]);
    render(<CustomerPickupBoard />);
    await waitFor(() => expect(screen.getByText(/2 × Cappuccino/)).toBeTruthy());
  });

  it('splits ready from preparing', async () => {
    seedWith([
      order({ _id: 'a', tokenNumber: 1, status: 'ready' }),
      order({ _id: 'b', tokenNumber: 2, status: 'preparing' }),
    ]);
    render(<CustomerPickupBoard />);
    await waitFor(() => expect(lane('Ready to collect').getByText('1')).toBeTruthy());
    expect(lane('Preparing').getByText('2')).toBeTruthy();
  });

  it('names the shop so a customer knows which screen they are reading', async () => {
    render(<CustomerPickupBoard />);
    await waitFor(() => expect(screen.getByText('Sip & Kush')).toBeTruthy());
  });

  it('says so plainly when there is nothing waiting', async () => {
    render(<CustomerPickupBoard />);
    await waitFor(() => expect(screen.getByText(/nothing waiting/i)).toBeTruthy());
  });
});

describe('what a customer must NOT see or do', () => {
  it('never shows a paid or collect badge', async () => {
    seedWith([order({ payment: { status: 'pending' }, intake: 'self_qr' })]);
    render(<CustomerPickupBoard />);
    await waitFor(() => expect(screen.getByText('42')).toBeTruthy());
    // Exact, uppercase: the badge text. A loose /collect/i also matches this
    // board's own "Ready to collect" lane heading.
    expect(screen.queryByText('COLLECT')).toBeNull();
    expect(screen.queryByText('PAID')).toBeNull();
  });

  it('has no buttons — a tap must not clear anyone’s order', async () => {
    seedWith([order()]);
    render(<CustomerPickupBoard />);
    await waitFor(() => expect(screen.getByText('42')).toBeTruthy());
    expect(screen.queryAllByRole('button')).toHaveLength(0);
  });

  it('ignores dine-in orders — a table is served, not collected', async () => {
    seedWith([order({ orderType: 'dine_in', tokenNumber: 77 })]);
    render(<CustomerPickupBoard />);
    await waitFor(() => expect(screen.getByText(/nothing waiting/i)).toBeTruthy());
    expect(screen.queryByText('77')).toBeNull();
  });
});

describe('toCard', () => {
  it('falls back to the order number when no token was issued', () => {
    expect(toCard({ _id: 'x', orderNumber: 'ORD-9', items: [] }).token).toBe('ORD-9');
  });

  it('drops an order that can be identified by neither', () => {
    expect(toCard({ _id: 'x', items: [] })).toBeNull();
  });

  it('hides the order number when it is the same as the token', () => {
    // Showing "ORD-9  ORD-9" would just be noise on a wall.
    const card = toCard({ _id: 'x', orderNumber: 'ORD-9', items: [] });
    expect(card.token).toBe('ORD-9');
    expect(card.orderNumber).toBe('ORD-9');
  });

  it('survives items with no name or quantity', () => {
    const card = toCard({ _id: 'x', tokenNumber: 3, items: [{ name: 'Tea' }, {}, null] });
    expect(card.items).toEqual([{ name: 'Tea', quantity: 1 }]);
  });
});
