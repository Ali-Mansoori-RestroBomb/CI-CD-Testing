import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { MemoryRouter } from 'react-router-dom';

/**
 * Fix-round IMPORTANT 2: on a hub origin there is no route to change a ticket's
 * status — wiring one needs a new op type the cloud's dispatch doesn't accept,
 * which is out of scope for this batch. Before this fix, `setError` was stubbed to
 * a no-op in hub mode, so tapping "Mark preparing" quietly did nothing: no banner,
 * no toast, just a button that appeared broken. This proves the board says so
 * plainly instead.
 */
vi.mock('../../../api/axiosInstance.js', () => ({
  default: { get: vi.fn(() => Promise.resolve({ data: [] })), patch: vi.fn(), post: vi.fn() },
}));
vi.mock('../../../hooks/useSocket.js', () => ({ useSocket: () => null }));
vi.mock('../../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ user: { restaurantId: 'r1', role: 'cashier' } }),
}));
vi.mock('../../../context/RestaurantContext.jsx', () => ({
  useRestaurant: () => ({ _id: 'r1', segment: 'restro', flags: {}, settings: {} }),
}));
vi.mock('../../../services/hubOrigin.js', () => ({ isHubOrigin: () => true }));

const HUB_ORDER = {
  _id: 'hub-c1', status: 'received', orderType: 'counter', tableNumber: null,
  createdAt: new Date().toISOString(), items: [{ name: 'Chai', quantity: 1 }],
  offline: { ref: 'A-1', clientOpId: 'c1' },
};
vi.mock('../../../services/hubOrders.js', () => ({
  useHubOrders: () => ({ orders: [HUB_ORDER], loading: false, error: '', fetchOrders: vi.fn() }),
}));

import axios from '../../../api/axiosInstance.js';
import KitchenDisplay from '../KitchenDisplay.jsx';

const renderBoard = () => render(<MemoryRouter><KitchenDisplay /></MemoryRouter>);

beforeEach(() => vi.clearAllMocks());

describe('hub-origin KDS — status actions are honestly locked, not silently broken', () => {
  it('shows the offline device reference on the ticket', async () => {
    // KdsOrderHeadline renders it as "#A-1" (kitchenUtils.js's kdsCounterDisplay
    // fallback to order.offline.ref, since a hub-origin order has no
    // tokenNumber/orderNumber yet — see hubOrders.js's applySynced for when it gets one).
    renderBoard();
    await waitFor(() => expect(screen.getByText(/#A-1/)).toBeInTheDocument());
  });

  it('tapping a status action tells the chef why nothing happened, instead of doing nothing silently', async () => {
    renderBoard();
    const markBtn = await screen.findByRole('button', { name: /mark preparing/i });
    fireEvent.click(markBtn);
    await waitFor(() =>
      expect(screen.getByText(/ticket status can.t be changed while the internet is down/i)).toBeInTheDocument(),
    );
    // And, crucially, it never even attempted the request the hub has no route for.
    expect(axios.patch).not.toHaveBeenCalled();
  });
});
