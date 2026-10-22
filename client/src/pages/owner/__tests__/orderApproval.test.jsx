// client/src/pages/owner/__tests__/orderApproval.test.jsx
//
// TDD for Task 4: Dashboard Accept/Reject UI + pending-approval surfacing
//
// Covers:
//  1. OrderDetailDrawer: pending_approval order shows Accept + Reject buttons
//     - Accept calls approveOrder endpoint
//     - Reject opens a required-reason input, then calls rejectOrder with reason
//     - 409 response ("already handled") shows a friendly message and closes
//  2. OrdersPage: "Pending approval (N)" banner lists pending orders
//     - The count reflects pending_approval orders in the list
//     - Inline Accept/Reject buttons on the banner call the correct endpoints
//     - order:pending_approval socket event triggers a list refresh

import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach } from 'vitest';

// ── Module mocks ─────────────────────────────────────────────────────────────

vi.mock('../../../api/axiosInstance.js', () => ({
  default: {
    get: vi.fn(() => Promise.resolve({ data: { orders: [], total: 0 } })),
    post: vi.fn(() => Promise.resolve({ data: {} })),
    patch: vi.fn(() => Promise.resolve({ data: {} })),
  },
}));

vi.mock('../../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ user: { restaurantId: 'r1', role: 'owner' } }),
}));

vi.mock('../../../context/RestaurantContext.jsx', () => ({
  useRestaurant: () => ({
    _id: 'r1',
    segment: 'restro',
    settings: { printerType: 'none', discounts: [] },
    paymentConfig: {},
    plan: { tier: 'growth', isActive: true, features: [] },
    flags: {},
    integrations: {},
  }),
}));

vi.mock('../../../hooks/useSocket.js', () => {
  let _listeners = {};
  const socket = {
    on: vi.fn((event, cb) => { _listeners[event] = cb; }),
    off: vi.fn(),
    _emit: (event) => { if (_listeners[event]) _listeners[event](); },
  };
  return { useSocket: () => socket, __socket: () => socket };
});

vi.mock('../../../hooks/useAggregatorRing.js', () => ({
  default: () => ({ pendingOrder: null, secondsRemaining: 0, dismiss: vi.fn() }),
}));

vi.mock('../../../services/printDispatcher.js', () => ({
  dispatchPrint: vi.fn(() => Promise.resolve()),
}));

vi.mock('../../../components/owner/KotReprintMenu.jsx', () => ({
  default: () => null,
}));

vi.mock('../../../components/aggregator/AggregatorRingModal.jsx', () => ({
  default: () => null,
}));

vi.mock('../../../components/aggregator/AudioUnlockBanner.jsx', () => ({
  default: () => null,
}));

vi.mock('../../../components/aggregator/DynoSyncStatus.jsx', () => ({
  default: () => null,
}));

vi.mock('qrcode.react', () => ({
  QRCodeSVG: () => <svg />,
}));

vi.mock('../spotmap/SettleSheet.jsx', () => ({
  default: () => null,
}));

// ── Imports after mocks ───────────────────────────────────────────────────────

import axios from '../../../api/axiosInstance.js';
import * as ordersApi from '../../../api/orders.js';
import OrderDetailDrawer from '../OrderDetailDrawer.jsx';
import OrdersPage from '../OrdersPage.jsx';

// ── Fixtures ─────────────────────────────────────────────────────────────────

const PENDING_ORDER = {
  _id: 'ord-pend',
  orderNumber: 'ORD-0042',
  orderType: 'dine_in',
  tableType: 'dine_in',
  tableNumber: 5,
  status: 'pending_approval',
  payment: { status: 'unpaid' },
  customerName: 'Priya',
  total: 350,
  subtotal: 350,
  items: [{ _id: 'i1', name: 'Vada Pav', quantity: 2, price: 175, billAdjustment: { voided: false } }],
  createdAt: new Date().toISOString(),
  delivery: {},
};

const RECEIVED_ORDER = {
  _id: 'ord-recv',
  orderNumber: 'ORD-0043',
  orderType: 'dine_in',
  tableType: 'dine_in',
  tableNumber: 6,
  status: 'received',
  payment: { status: 'unpaid' },
  customerName: 'Raj',
  total: 200,
  subtotal: 200,
  items: [{ _id: 'i2', name: 'Chai', quantity: 1, price: 200, billAdjustment: { voided: false } }],
  createdAt: new Date().toISOString(),
  delivery: {},
};

// ── OrderDetailDrawer: pending_approval ───────────────────────────────────────

describe('OrderDetailDrawer — pending_approval', () => {
  function renderDrawer(order, overrides = {}) {
    return render(
      <OrderDetailDrawer
        order={order}
        onClose={overrides.onClose || vi.fn()}
        onStatusUpdate={overrides.onStatusUpdate || vi.fn()}
        onAssignRider={vi.fn()}
        riders={[]}
        printerActions={null}
      />
    );
  }

  beforeEach(() => vi.clearAllMocks());

  it('shows Accept and Reject buttons for a pending_approval order', () => {
    renderDrawer(PENDING_ORDER);
    expect(screen.getByRole('button', { name: /accept/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /reject/i })).toBeInTheDocument();
  });

  it('does NOT show Accept/Reject buttons for a received order', () => {
    renderDrawer(RECEIVED_ORDER);
    expect(screen.queryByRole('button', { name: /^accept$/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^reject$/i })).not.toBeInTheDocument();
  });

  it('Accept calls PATCH .../approve and closes the drawer', async () => {
    const onClose = vi.fn();
    const onStatusUpdate = vi.fn();
    axios.patch.mockResolvedValue({ data: { order: { ...PENDING_ORDER, status: 'received' } } });

    renderDrawer(PENDING_ORDER, { onClose, onStatusUpdate });

    fireEvent.click(screen.getByRole('button', { name: /accept/i }));

    await waitFor(() =>
      expect(axios.patch).toHaveBeenCalledWith(
        '/restaurants/r1/orders/ord-pend/approve',
        {}
      )
    );
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it('Reject opens a required-reason input when clicked', () => {
    renderDrawer(PENDING_ORDER);
    fireEvent.click(screen.getByRole('button', { name: /reject/i }));
    expect(screen.getByPlaceholderText(/reason/i)).toBeInTheDocument();
  });

  it('Reject does not call the endpoint when reason is empty', async () => {
    renderDrawer(PENDING_ORDER);
    fireEvent.click(screen.getByRole('button', { name: /reject/i }));

    // Try to confirm without typing a reason
    const confirmBtn = screen.getByRole('button', { name: /confirm reject/i });
    fireEvent.click(confirmBtn);

    // Should NOT call the endpoint
    await new Promise((r) => setTimeout(r, 50));
    expect(axios.patch).not.toHaveBeenCalled();
    expect(screen.getByText(/reason is required/i)).toBeInTheDocument();
  });

  it('Reject calls PATCH .../reject with the reason and closes', async () => {
    const onClose = vi.fn();
    axios.patch.mockResolvedValue({ data: { order: { ...PENDING_ORDER, status: 'rejected' } } });

    renderDrawer(PENDING_ORDER, { onClose });
    fireEvent.click(screen.getByRole('button', { name: /reject/i }));

    const input = screen.getByPlaceholderText(/reason/i);
    fireEvent.change(input, { target: { value: 'Out of stock' } });

    fireEvent.click(screen.getByRole('button', { name: /confirm reject/i }));

    await waitFor(() =>
      expect(axios.patch).toHaveBeenCalledWith(
        '/restaurants/r1/orders/ord-pend/reject',
        { captainNote: 'Out of stock' }
      )
    );
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it('shows a friendly message on 409 (already handled) without crashing', async () => {
    const err409 = Object.assign(new Error('Conflict'), {
      response: { status: 409, data: { error: 'Order already processed' } },
    });
    axios.patch.mockRejectedValue(err409);

    renderDrawer(PENDING_ORDER);
    fireEvent.click(screen.getByRole('button', { name: /accept/i }));

    await waitFor(() =>
      expect(screen.getByText(/already handled/i)).toBeInTheDocument()
    );
  });

  it('shows the rejection reason for a rejected order', () => {
    const REJECTED_ORDER = {
      ...PENDING_ORDER,
      status: 'rejected',
      captainNote: 'Item unavailable',
    };
    renderDrawer(REJECTED_ORDER);
    expect(screen.getByText(/item unavailable/i)).toBeInTheDocument();
  });
});

// ── OrdersPage: Pending approval (N) banner ───────────────────────────────────

describe('OrdersPage — pending approval banner', () => {
  beforeEach(() => vi.clearAllMocks());

  // 9 Teas #15: an app order placed without the phone's location is flagged.
  it('tags a pending order placed without a location "Location not shared"', async () => {
    axios.get.mockResolvedValue({ data: { orders: [{ ...PENDING_ORDER, locationCheck: { verdict: 'no_location' } }], total: 1 } });
    render(
      <MemoryRouter initialEntries={['/orders']}>
        <OrdersPage />
      </MemoryRouter>
    );
    await waitFor(() => expect(screen.getByText('Location not shared')).toBeInTheDocument());
  });

  it('shows a "Pending approval (1)" section when one pending order exists', async () => {
    axios.get.mockResolvedValue({ data: { orders: [PENDING_ORDER, RECEIVED_ORDER], total: 2 } });

    render(
      <MemoryRouter initialEntries={['/orders']}>
        <OrdersPage />
      </MemoryRouter>
    );

    // The banner header span contains "Pending approval (1)"
    await waitFor(() => {
      const els = screen.getAllByText(/pending approval/i);
      // At least one element should contain "(1)" — the banner header
      const banner = els.find((el) => el.textContent.includes('(1)'));
      expect(banner).toBeTruthy();
    });
  });

  it('does not show the banner when there are no pending orders', async () => {
    axios.get.mockResolvedValue({ data: { orders: [RECEIVED_ORDER], total: 1 } });

    render(
      <MemoryRouter initialEntries={['/orders']}>
        <OrdersPage />
      </MemoryRouter>
    );

    // Wait for orders to load
    await waitFor(() => expect(axios.get).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 100));

    // No banner header — only the status badge may say "pending approval"
    // but that's not present since there are no pending orders
    const els = screen.queryAllByText(/pending approval/i);
    const hasBanner = els.some((el) => el.textContent.includes('('));
    expect(hasBanner).toBe(false);
  });

  it('inline Accept on banner row calls PATCH .../approve', async () => {
    axios.get.mockResolvedValue({ data: { orders: [PENDING_ORDER], total: 1 } });
    axios.patch.mockResolvedValue({ data: { order: { ...PENDING_ORDER, status: 'received' } } });

    render(
      <MemoryRouter initialEntries={['/orders']}>
        <OrdersPage />
      </MemoryRouter>
    );

    // Wait for banner to appear
    await waitFor(() => {
      const els = screen.getAllByText(/pending approval/i);
      expect(els.some((el) => el.textContent.includes('(1)'))).toBe(true);
    });

    // Click inline Accept — there's one Accept button on the banner
    const acceptBtn = screen.getByRole('button', { name: /^accept$/i });
    fireEvent.click(acceptBtn);

    await waitFor(() =>
      expect(axios.patch).toHaveBeenCalledWith(
        '/restaurants/r1/orders/ord-pend/approve',
        {}
      )
    );
  });

  it('inline Reject on banner row calls PATCH .../reject with reason after input', async () => {
    axios.get.mockResolvedValue({ data: { orders: [PENDING_ORDER], total: 1 } });
    axios.patch.mockResolvedValue({ data: { order: { ...PENDING_ORDER, status: 'rejected' } } });

    render(
      <MemoryRouter initialEntries={['/orders']}>
        <OrdersPage />
      </MemoryRouter>
    );

    await waitFor(() => {
      const els = screen.getAllByText(/pending approval/i);
      expect(els.some((el) => el.textContent.includes('(1)'))).toBe(true);
    });

    // Click inline Reject — aria-label="Reject" on the banner row
    const rejectBtn = screen.getByRole('button', { name: /^reject$/i });
    fireEvent.click(rejectBtn);

    // A reason input should appear
    const reasonInput = await screen.findByPlaceholderText(/reason for rejection/i);
    fireEvent.change(reasonInput, { target: { value: 'Busy right now' } });

    const confirmBtn = screen.getByRole('button', { name: /confirm reject/i });
    fireEvent.click(confirmBtn);

    await waitFor(() =>
      expect(axios.patch).toHaveBeenCalledWith(
        '/restaurants/r1/orders/ord-pend/reject',
        { captainNote: 'Busy right now' }
      )
    );
  });

  it('order:pending_approval socket event triggers a list refresh', async () => {
    // Initial empty list
    axios.get.mockResolvedValue({ data: { orders: [], total: 0 } });

    const { __socket } = await import('../../../hooks/useSocket.js');

    render(
      <MemoryRouter initialEntries={['/orders']}>
        <OrdersPage />
      </MemoryRouter>
    );

    // Wait for initial load: orders + summary + riders = 3 calls
    await waitFor(() => expect(axios.get).toHaveBeenCalledTimes(3));

    const callsBefore = axios.get.mock.calls.length;

    // Simulate socket event — should trigger fetchOrders + fetchSummary
    __socket()._emit('order:pending_approval');

    await waitFor(() =>
      expect(axios.get.mock.calls.length).toBeGreaterThan(callsBefore)
    );
    expect(axios.get.mock.calls.length).toBeGreaterThanOrEqual(callsBefore + 2);
  });
});
