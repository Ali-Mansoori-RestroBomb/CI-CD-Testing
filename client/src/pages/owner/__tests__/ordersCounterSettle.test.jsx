// client/src/pages/owner/__tests__/ordersCounterSettle.test.jsx
//
// TDD for Task 6: Settle/Pay action for unpaid counter orders.
//
// RED: Settle/Pay button + Paid badge don't exist yet in OrdersPage.
// GREEN after: implementing the settle action + SettleSheet(mode="order").

import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

// ── Module mocks ─────────────────────────────────────────────────────────────

vi.mock('qrcode.react', () => ({
  QRCodeSVG: ({ value, ...props }) => (
    <svg data-testid="upi-qr" data-value={value} {...props} />
  ),
}));

vi.mock('../../../api/axiosInstance.js', () => ({
  default: {
    get: vi.fn(() => Promise.resolve({ data: { orders: [], total: 0 } })),
    post: vi.fn(() => Promise.resolve({ data: { ok: true } })),
    patch: vi.fn(() => Promise.resolve({ data: {} })),
  },
}));

vi.mock('../../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ user: { restaurantId: 'r1', role: 'owner' } }),
}));

vi.mock('../../../context/RestaurantContext.jsx', () => ({
  useRestaurant: () => ({
    _id: 'r1',
    segment: 'cafe',
    settings: {
      printerType: 'none',
      discounts: [{ name: '10% off', type: 'percent', value: 10 }],
    },
    paymentConfig: { upiId: 'owner@upi' },
    plan: { tier: 'growth', isActive: true, features: [] },
    flags: {},
    integrations: {},
  }),
}));

// useSearchParams now used by OrdersPage — stub to avoid needing a Router wrapper.
vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom');
  return { ...actual, useSearchParams: () => [new URLSearchParams(), vi.fn()] };
});

vi.mock('../../../hooks/useSocket.js', () => ({
  useSocket: () => null,
}));

vi.mock('../../../hooks/useAggregatorRing.js', () => ({
  default: () => ({ pendingOrder: null, secondsRemaining: 0, dismiss: vi.fn() }),
}));

vi.mock('../../../services/printDispatcher.js', () => ({
  dispatchPrint: vi.fn(() => Promise.resolve()),
}));

vi.mock('../../../components/owner/KotReprintMenu.jsx', () => ({
  default: () => null,
}));

vi.mock('./OrderDetailDrawer.jsx', () => ({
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

// SettleSheet mock — renders a minimal dialog and exposes its onConfirm so tests
// can invoke it directly with a custom discount argument.
let capturedOnConfirm = null;
vi.mock('../spotmap/SettleSheet.jsx', () => ({
  default: ({ onConfirm, primaryLabel, onClose }) => {
    capturedOnConfirm = onConfirm;
    return (
      <div role="dialog">
        <button onClick={() => onConfirm?.({ paymentMethod: 'cash' })}>{primaryLabel}</button>
        <button onClick={onClose}>Close</button>
      </div>
    );
  },
}));

// ── Import after mocks ────────────────────────────────────────────────────────

import axios from '../../../api/axiosInstance.js';
import OrdersPage from '../OrdersPage.jsx';

// ── Fixtures ─────────────────────────────────────────────────────────────────

const UNPAID_COUNTER_ORDER = {
  _id: 'ord1',
  orderNumber: 'ORD-0001',
  tokenNumber: 42,
  orderType: 'counter',
  tableType: 'counter',
  status: 'received',
  payment: { status: 'unpaid' },
  customerName: 'Walk-in',
  total: 150,
  items: [
    { name: 'Chai', quantity: 2, price: 30 },
    { name: 'Samosa', quantity: 1, price: 90 },
  ],
  createdAt: new Date().toISOString(),
  delivery: {},
};

const PAID_COUNTER_ORDER = {
  _id: 'ord2',
  orderNumber: 'ORD-0002',
  tokenNumber: 43,
  orderType: 'counter',
  tableType: 'counter',
  status: 'served',
  payment: { status: 'paid' },
  customerName: 'Walk-in 2',
  total: 200,
  items: [{ name: 'Coffee', quantity: 1, price: 200 }],
  createdAt: new Date().toISOString(),
  delivery: {},
};

const DINE_IN_ORDER = {
  _id: 'ord3',
  orderNumber: 'ORD-0003',
  orderType: 'dine_in',
  tableType: 'dine_in',
  tableNumber: 5,
  status: 'preparing',
  payment: { status: 'unpaid' },
  customerName: 'Table 5',
  total: 300,
  items: [{ name: 'Burger', quantity: 1, price: 300 }],
  createdAt: new Date().toISOString(),
  delivery: {},
};

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('OrdersPage — counter settle', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('unpaid counter order', () => {
    beforeEach(() => {
      axios.get.mockResolvedValue({
        data: { orders: [UNPAID_COUNTER_ORDER], total: 1 },
      });
    });

    it('shows a "Settle / Pay" action button for the unpaid counter order', async () => {
      render(<OrdersPage />);
      await waitFor(() =>
        expect(screen.getByRole('button', { name: /settle \/ pay/i })).toBeInTheDocument()
      );
    });

    it('clicking "Settle / Pay" opens the SettleSheet dialog', async () => {
      render(<OrdersPage />);
      const settleBtn = await screen.findByRole('button', { name: /settle \/ pay/i });
      fireEvent.click(settleBtn);
      // SettleSheet renders as a dialog
      await waitFor(() =>
        expect(screen.getByRole('dialog')).toBeInTheDocument()
      );
    });

    it('SettleSheet shows "Pay & print bill" as the primary label', async () => {
      render(<OrdersPage />);
      const settleBtn = await screen.findByRole('button', { name: /settle \/ pay/i });
      fireEvent.click(settleBtn);
      await waitFor(() =>
        expect(
          screen.getByRole('button', { name: /pay & print bill/i })
        ).toBeInTheDocument()
      );
    });

    it('confirming with cash calls POST /restaurants/r1/orders/ord1/settle with { paymentMethod: "cash" }', async () => {
      axios.post.mockResolvedValue({ data: { ok: true } });
      // After settle, GET /orders is called again to refresh
      axios.get
        .mockResolvedValueOnce({ data: { orders: [UNPAID_COUNTER_ORDER], total: 1 } }) // initial fetch
        .mockResolvedValueOnce({ data: { orders: [], total: 1 } }) // summary
        .mockResolvedValueOnce({ data: [] }) // riders
        .mockResolvedValueOnce({ data: { orders: [], total: 0 } }); // refresh after settle

      render(<OrdersPage />);

      // Open settle sheet
      const settleBtn = await screen.findByRole('button', { name: /settle \/ pay/i });
      fireEvent.click(settleBtn);

      // Cash is default — click primary CTA
      const primaryBtn = await screen.findByRole('button', { name: /pay & print bill/i });
      fireEvent.click(primaryBtn);

      await waitFor(() =>
        expect(axios.post).toHaveBeenCalledWith(
          '/restaurants/r1/orders/ord1/settle',
          expect.objectContaining({ paymentMethod: 'cash' })
        )
      );
    });

    it('forwards manualDiscount to POST /settle when SettleSheet onConfirm is called with a discount', async () => {
      axios.post.mockResolvedValue({ data: { ok: true } });
      axios.get
        .mockResolvedValueOnce({ data: { orders: [UNPAID_COUNTER_ORDER], total: 1 } })
        .mockResolvedValue({ data: { orders: [], total: 0 } });

      render(<OrdersPage />);

      // Open the settle sheet
      const settleBtn = await screen.findByRole('button', { name: /settle \/ pay/i });
      fireEvent.click(settleBtn);

      // SettleSheet mock is now rendered; capturedOnConfirm holds the prop passed by OrdersPage.
      await waitFor(() => expect(capturedOnConfirm).toBeTruthy());

      // Simulate SettleSheet calling onConfirm with a manualDiscount (as the real component does
      // when a cashier selects a discount preset before confirming).
      capturedOnConfirm(
        { paymentMethod: 'cash' },
        { name: '10% off', type: 'percentage', value: 10 }
      );

      await waitFor(() =>
        expect(axios.post).toHaveBeenCalledWith(
          '/restaurants/r1/orders/ord1/settle',
          expect.objectContaining({
            paymentMethod: 'cash',
            manualDiscount: expect.objectContaining({ name: '10% off', value: 10 }),
          })
        )
      );
    });

    it('does NOT show Settle/Pay for an unpaid DINE-IN order', async () => {
      axios.get.mockResolvedValue({
        data: { orders: [DINE_IN_ORDER], total: 1 },
      });
      render(<OrdersPage />);
      await waitFor(() =>
        expect(screen.queryByRole('button', { name: /settle \/ pay/i })).not.toBeInTheDocument()
      );
    });
  });

  describe('paid counter order', () => {
    beforeEach(() => {
      axios.get.mockResolvedValue({
        data: { orders: [PAID_COUNTER_ORDER], total: 1 },
      });
    });

    it('shows a "Paid" indicator for a paid counter order', async () => {
      render(<OrdersPage />);
      await waitFor(() =>
        expect(screen.getByText(/^paid$/i)).toBeInTheDocument()
      );
    });

    it('does NOT show "Settle / Pay" for a paid counter order', async () => {
      render(<OrdersPage />);
      // Wait for orders to load
      await waitFor(() =>
        expect(screen.queryByRole('button', { name: /settle \/ pay/i })).not.toBeInTheDocument()
      );
    });
  });
});
