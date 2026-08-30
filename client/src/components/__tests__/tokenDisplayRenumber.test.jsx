// TokenDisplay's live lists are keyed by the order's own id, not its raw token
// number — required for the token-rollover sweep (server-side cron) to be able
// to change an order's tokenNumber mid-service without orphaning or duplicating
// its card here. See 2026-08-30-open-table-token-rollover-design.md.
import { render, screen, waitFor, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../api/axiosInstance.js', () => ({
  default: { get: vi.fn(() => Promise.resolve({ data: { orders: [] } })) },
}));
vi.mock('../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ user: { restaurantId: 'r1', role: 'owner' } }),
}));

function fakeSocket() {
  const handlers = {};
  return {
    on: (ev, fn) => { (handlers[ev] = handlers[ev] || []).push(fn); },
    off: (ev, fn) => { handlers[ev] = (handlers[ev] || []).filter((f) => f !== fn); },
    emit: (ev, p) => { (handlers[ev] || []).forEach((f) => f(p)); },
  };
}
const socket = fakeSocket();
vi.mock('../../hooks/useSocket.js', () => ({ useSocket: () => socket }));

import TokenDisplay from '../TokenDisplay.jsx';

const counterOrder = (over = {}) => ({
  _id: 'o1',
  orderType: 'counter',
  tokenNumber: 47,
  orderNumber: 'ORD-0047',
  status: 'preparing',
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
});

describe('TokenDisplay — keyed by order id, not raw token', () => {
  it('a renumber (same order, new token) updates the card in place — no orphan, no duplicate', async () => {
    render(<TokenDisplay fullScreen />);
    act(() => { socket.emit('order:updated', counterOrder({ tokenNumber: 47, status: 'preparing' })); });
    await waitFor(() => expect(screen.getByText('#47')).toBeInTheDocument());

    // Same order id, new token — as the rollover cron's order:updated re-emit would carry.
    act(() => { socket.emit('order:updated', counterOrder({ tokenNumber: 1, status: 'preparing' })); });
    await waitFor(() => expect(screen.getByText('#1')).toBeInTheDocument());
    expect(screen.queryByText('#47')).not.toBeInTheDocument();
    // Exactly one card, not two.
    expect(screen.getAllByText(/^#/)).toHaveLength(1);
  });

  it('a renumber while the order is already in the ready list keeps it in the ready list, updated', async () => {
    render(<TokenDisplay fullScreen />);
    act(() => { socket.emit('order:ready', counterOrder({ tokenNumber: 47, status: 'ready' })); });
    await waitFor(() => expect(screen.getByText('#47')).toBeInTheDocument());
    expect(screen.getByText('READY')).toBeInTheDocument();

    act(() => { socket.emit('order:updated', counterOrder({ tokenNumber: 1, status: 'ready' })); });
    await waitFor(() => expect(screen.getByText('#1')).toBeInTheDocument());
    expect(screen.getByText('READY')).toBeInTheDocument();
    expect(screen.queryByText('#47')).not.toBeInTheDocument();
    expect(screen.getAllByText(/^#/)).toHaveLength(1);
  });

  it('a different order that happens to land on a token another order used to hold is tracked separately', async () => {
    render(<TokenDisplay fullScreen />);
    // Order A gets renumbered away from #47...
    act(() => { socket.emit('order:updated', counterOrder({ _id: 'a', tokenNumber: 47, status: 'preparing' })); });
    act(() => { socket.emit('order:updated', counterOrder({ _id: 'a', tokenNumber: 1, status: 'preparing' })); });
    await waitFor(() => expect(screen.getByText('#1')).toBeInTheDocument());

    // ...and a genuinely different order (different id) later mints #47 for itself.
    act(() => { socket.emit('order:updated', counterOrder({ _id: 'b', tokenNumber: 47, status: 'preparing' })); });
    await waitFor(() => expect(screen.getByText('#47')).toBeInTheDocument());
    // Both cards present — order id kept them distinct.
    expect(screen.getByText('#1')).toBeInTheDocument();
    expect(screen.getAllByText(/^#/)).toHaveLength(2);
  });

  it('order:ready moves the order out of the making list by id', async () => {
    render(<TokenDisplay fullScreen />);
    act(() => { socket.emit('order:updated', counterOrder({ status: 'preparing' })); });
    await waitFor(() => expect(screen.getByText('Making')).toBeInTheDocument());

    act(() => { socket.emit('order:ready', counterOrder({ status: 'ready' })); });
    await waitFor(() => expect(screen.getByText('READY')).toBeInTheDocument());
    expect(screen.queryByText('Making')).not.toBeInTheDocument();
  });

  it('served/delivered clears the order from both lists', async () => {
    render(<TokenDisplay fullScreen />);
    act(() => { socket.emit('order:ready', counterOrder({ status: 'ready' })); });
    await waitFor(() => expect(screen.getByText('#47')).toBeInTheDocument());

    act(() => { socket.emit('order:updated', counterOrder({ status: 'served' })); });
    await waitFor(() => expect(screen.queryByText('#47')).not.toBeInTheDocument());
  });
});
