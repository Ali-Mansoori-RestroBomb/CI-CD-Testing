// client/src/pages/owner/__tests__/ordersPushDeeplink.test.jsx
//
// Tests for the push-notification deep-link feature on OrdersPage.
//
// When a web-push notification is tapped the browser navigates to
//   /orders?focus=ORD-XXXX
// OrdersPage must:
//   1. Seed the search box with the focus value so the list filters.
//   2. Auto-open the matching order's detail drawer once orders load.
//   3. Consume the param once — no re-trigger on subsequent renders.
// Without the ?focus param the page behaves exactly as before.

import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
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
    segment: 'restro',
    settings: { printerType: 'none', discounts: [] },
    paymentConfig: {},
    plan: { tier: 'growth', isActive: true, features: [] },
    flags: {},
    integrations: {},
  }),
}));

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

vi.mock('../../../components/aggregator/AggregatorRingModal.jsx', () => ({
  default: () => null,
}));

vi.mock('../../../components/aggregator/AudioUnlockBanner.jsx', () => ({
  default: () => null,
}));

vi.mock('../../../components/aggregator/DynoSyncStatus.jsx', () => ({
  default: () => null,
}));

// OrderDetailDrawer: render a sentinel element when selectedOrder is set so
// tests can assert the drawer opened without needing the real drawer's deps.
// Path is relative to this test file — ../OrderDetailDrawer.jsx resolves to
// pages/owner/OrderDetailDrawer.jsx, matching the import in OrdersPage.jsx.
vi.mock('../OrderDetailDrawer.jsx', () => ({
  default: ({ order }) =>
    order ? <div data-testid="order-detail-drawer" data-order-number={order.orderNumber} /> : null,
}));

vi.mock('../spotmap/SettleSheet.jsx', () => ({
  default: () => null,
}));

// ── Import after mocks ────────────────────────────────────────────────────────

import axios from '../../../api/axiosInstance.js';
import OrdersPage from '../OrdersPage.jsx';

// ── Fixtures ─────────────────────────────────────────────────────────────────

const ORDER_0012 = {
  _id: 'ord12',
  orderNumber: 'ORD-0012',
  orderType: 'dine_in',
  tableType: 'dine_in',
  tableNumber: 3,
  status: 'received',
  payment: { status: 'unpaid' },
  customerName: 'Table 3',
  total: 400,
  items: [{ name: 'Biryani', quantity: 1, price: 400 }],
  createdAt: new Date().toISOString(),
  delivery: {},
};

const OTHER_ORDER = {
  _id: 'ord11',
  orderNumber: 'ORD-0011',
  orderType: 'dine_in',
  tableType: 'dine_in',
  tableNumber: 2,
  status: 'received',
  payment: { status: 'unpaid' },
  customerName: 'Table 2',
  total: 200,
  items: [{ name: 'Salad', quantity: 1, price: 200 }],
  createdAt: new Date().toISOString(),
  delivery: {},
};

// Helper to render inside MemoryRouter at a given path.
function renderAt(path) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <OrdersPage />
    </MemoryRouter>
  );
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('OrdersPage — push notification deep-link (?focus param)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('with ?focus=ORD-0012', () => {
    beforeEach(() => {
      // First GET returns orders; subsequent calls (summary, riders) return empty.
      axios.get
        .mockResolvedValueOnce({ data: { orders: [ORDER_0012, OTHER_ORDER], total: 2 } })
        .mockResolvedValue({ data: { orders: [], total: 0 } });
    });

    it('seeds the search box with the focus value', async () => {
      renderAt('/orders?focus=ORD-0012');
      // The search input should be pre-filled with "ORD-0012".
      await waitFor(() => {
        const input = screen.getByPlaceholderText(/search orders/i);
        expect(input.value).toBe('ORD-0012');
      });
    });

    it('auto-opens OrderDetailDrawer for the matching order', async () => {
      renderAt('/orders?focus=ORD-0012');
      await waitFor(() => {
        const drawer = screen.queryByTestId('order-detail-drawer');
        expect(drawer).toBeInTheDocument();
        expect(drawer.getAttribute('data-order-number')).toBe('ORD-0012');
      });
    });

    it('does not open the drawer for a non-matching order', async () => {
      // Only OTHER_ORDER in the list — no match for ORD-0012.
      axios.get
        .mockReset()
        .mockResolvedValueOnce({ data: { orders: [OTHER_ORDER], total: 1 } })
        .mockResolvedValue({ data: { orders: [], total: 0 } });

      renderAt('/orders?focus=ORD-0012');

      // Wait for orders to settle
      await waitFor(() => screen.queryByText('ORD-0011'));

      // Drawer should NOT open (no matching order).
      expect(screen.queryByTestId('order-detail-drawer')).not.toBeInTheDocument();
    });
  });

  describe('without ?focus param', () => {
    beforeEach(() => {
      axios.get
        .mockResolvedValueOnce({ data: { orders: [ORDER_0012], total: 1 } })
        .mockResolvedValue({ data: { orders: [], total: 0 } });
    });

    it('search box is empty on mount', async () => {
      renderAt('/orders');
      await waitFor(() => {
        const input = screen.getByPlaceholderText(/search orders/i);
        expect(input.value).toBe('');
      });
    });

    it('does not open the drawer automatically', async () => {
      renderAt('/orders');
      // Wait for orders to render
      await waitFor(() => screen.queryByText('ORD-0012'));
      expect(screen.queryByTestId('order-detail-drawer')).not.toBeInTheDocument();
    });
  });
});
