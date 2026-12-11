// The register must live-refresh when orders change elsewhere (e.g. a settled
// bill voided from the Orders page) — previously it fetched only on mount, so
// the drawer kept showing the voided sale until you re-opened the page.

import { render, waitFor, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const getCurrentShiftMock = vi.fn(() => Promise.resolve({ data: { open: false, lastClose: null } }));
vi.mock('../../../api/cashRegister.js', () => ({
  getCurrentShift: (...a) => getCurrentShiftMock(...a),
  openShift: vi.fn(),
  editCurrentShift: vi.fn(),
}));
vi.mock('../../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ user: { restaurantId: 'r1', role: 'owner' } }),
}));
vi.mock('../../../context/RestaurantContext.jsx', () => ({
  useRestaurant: () => ({ _id: 'r1', plan: { tier: 'growth', isActive: true } }),
}));
vi.mock('../../../config/plans.js', () => ({ hasPlanFeature: () => true }));

function fakeSocket() {
  const handlers = {};
  return {
    on: (ev, fn) => { (handlers[ev] = handlers[ev] || []).push(fn); },
    off: (ev, fn) => { handlers[ev] = (handlers[ev] || []).filter((f) => f !== fn); },
    emit: (ev, payload) => { (handlers[ev] || []).forEach((f) => f(payload)); },
  };
}
const socket = fakeSocket();
vi.mock('../../../hooks/useSocket.js', () => ({ useSocket: () => socket }));

import CashRegisterPage from './CashRegisterPage.jsx';

beforeEach(() => getCurrentShiftMock.mockClear());

describe('CashRegisterPage live refresh', () => {
  it('refetches the drawer when an order:updated event arrives (debounced)', async () => {
    render(<CashRegisterPage />);
    await waitFor(() => expect(getCurrentShiftMock).toHaveBeenCalledTimes(1));

    // Burst of events (void emits order:updated) → exactly one extra refetch.
    act(() => {
      socket.emit('order:updated', { _id: 'o1', status: 'cancelled' });
      socket.emit('order:updated', { _id: 'o1', status: 'cancelled' });
    });
    await waitFor(() => expect(getCurrentShiftMock).toHaveBeenCalledTimes(2), { timeout: 2000 });
  });

  it('order:new also triggers a refresh', async () => {
    render(<CashRegisterPage />);
    await waitFor(() => expect(getCurrentShiftMock).toHaveBeenCalledTimes(1));
    act(() => { socket.emit('order:new', { _id: 'o2' }); });
    await waitFor(() => expect(getCurrentShiftMock).toHaveBeenCalledTimes(2), { timeout: 2000 });
  });
});
