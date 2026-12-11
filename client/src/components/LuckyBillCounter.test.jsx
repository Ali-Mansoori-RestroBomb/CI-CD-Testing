// LuckyBillCounter — live chip showing the lucky-bill cycle position.
// Hidden when the feature is off; highlights when the NEXT bill is free.

import { render, screen, waitFor, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const luckyRef = { current: { enabled: false } };
vi.mock('../api/axiosInstance.js', () => ({
  default: { get: vi.fn(() => Promise.resolve({ data: luckyRef.current })) },
}));
vi.mock('../store/authStore.js', () => ({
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
vi.mock('../hooks/useSocket.js', () => ({ useSocket: () => socket }));

import axios from '../api/axiosInstance.js';
import LuckyBillCounter from './LuckyBillCounter.jsx';

beforeEach(() => {
  vi.clearAllMocks();
  luckyRef.current = { enabled: false };
});

describe('LuckyBillCounter', () => {
  it('renders nothing when the feature is off', async () => {
    const { container } = render(<LuckyBillCounter />);
    await waitFor(() => expect(axios.get).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it('shows the position within the cycle (count 47 of every-3 → 2/3)', async () => {
    luckyRef.current = { enabled: true, everyN: 3, count: 47, nextIsFree: true };
    render(<LuckyBillCounter />);
    await waitFor(() => expect(screen.getByText(/90th customer 2\/3/i)).toBeInTheDocument());
    expect(screen.getByText(/next free/i)).toBeInTheDocument();
  });

  it('mid-cycle: no FREE highlight', async () => {
    luckyRef.current = { enabled: true, everyN: 90, count: 47, nextIsFree: false };
    render(<LuckyBillCounter />);
    await waitFor(() => expect(screen.getByText(/90th customer 47\/90/i)).toBeInTheDocument());
    expect(screen.queryByText(/next free/i)).not.toBeInTheDocument();
  });

  it('refreshes when an order event lands (a settle bumps the counter)', async () => {
    luckyRef.current = { enabled: true, everyN: 3, count: 1, nextIsFree: false };
    render(<LuckyBillCounter />);
    await waitFor(() => expect(screen.getByText(/90th customer 1\/3/i)).toBeInTheDocument());

    luckyRef.current = { enabled: true, everyN: 3, count: 2, nextIsFree: true };
    act(() => { socket.emit('order:updated', { _id: 'o1' }); });
    await waitFor(() => expect(screen.getByText(/90th customer 2\/3/i)).toBeInTheDocument(), { timeout: 3000 });
  });
});
