// client/src/pages/owner/__tests__/ordersRowActions.test.jsx
//
// Orders page row actions:
//   - Kitchen-prep transitions (Start prep, Ready) are NOT on the Orders page (KDS owns them).
//   - Front-of-house actions (Served) remain.
//   - A row overflow (⋮) menu exposes "Cancel order" → opens the shared CancelOrderModal.

import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('qrcode.react', () => ({ QRCodeSVG: (p) => <svg data-testid="upi-qr" {...p} /> }));

const ORDERS = [
  { _id: 'o1', orderNumber: 'ORD-0001', status: 'received',  orderType: 'dine_in', tableNumber: 1, total: 100, items: [{ name: 'Tea', quantity: 1 }], createdAt: new Date().toISOString() },
  { _id: 'o2', orderNumber: 'ORD-0002', status: 'preparing', orderType: 'dine_in', tableNumber: 2, total: 200, items: [{ name: 'Coffee', quantity: 1 }], createdAt: new Date().toISOString() },
  { _id: 'o3', orderNumber: 'ORD-0003', status: 'ready',     orderType: 'dine_in', tableNumber: 3, total: 300, items: [{ name: 'Cake', quantity: 1 }], createdAt: new Date().toISOString() },
];

vi.mock('../../../api/axiosInstance.js', () => ({
  default: {
    get: vi.fn((url) => {
      if (url.includes('/orders/summary')) return Promise.resolve({ data: {} });
      if (url.includes('/riders')) return Promise.resolve({ data: { riders: [] } });
      if (url.includes('/orders')) return Promise.resolve({ data: { orders: ORDERS, total: ORDERS.length } });
      return Promise.resolve({ data: {} });
    }),
    post: vi.fn(() => Promise.resolve({ data: { ok: true, order: { ...ORDERS[0], status: 'cancelled' } } })),
    patch: vi.fn(() => Promise.resolve({ data: {} })),
  },
}));

vi.mock('../../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ user: { restaurantId: 'r1', role: 'owner' } }),
}));
vi.mock('../../../context/RestaurantContext.jsx', () => ({
  useRestaurant: () => ({ _id: 'r1', segment: 'cafe', settings: { printerType: 'none' }, plan: { tier: 'growth', isActive: true, features: [] }, flags: {}, integrations: {} }),
}));
vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom');
  return { ...actual, useSearchParams: () => [new URLSearchParams(), vi.fn()] };
});
vi.mock('../../../hooks/useSocket.js', () => ({ useSocket: () => null }));
vi.mock('../../../hooks/useAggregatorRing.js', () => ({ default: () => ({ pendingOrder: null, secondsRemaining: 0, dismiss: vi.fn() }) }));
vi.mock('../../../services/printDispatcher.js', () => ({ dispatchPrint: vi.fn(() => Promise.resolve()) }));
vi.mock('../../../components/owner/KotReprintMenu.jsx', () => ({ default: () => null }));
vi.mock('./OrderDetailDrawer.jsx', () => ({ default: () => null }));

import OrdersPage from '../OrdersPage.jsx';

describe('OrdersPage row actions', () => {
  beforeEach(() => vi.clearAllMocks());

  it('does NOT show Start prep or Ready (kitchen-owned) but keeps Served', async () => {
    render(<OrdersPage />);
    await screen.findByText(/ORD-0001/);
    // Kitchen-prep action buttons are gone (the status badge "ready" may still show):
    expect(screen.queryByText('Start prep')).toBeNull();
    expect(screen.queryByText('Ready ✓')).toBeNull();
    // Front-of-house action button for the ready dine-in order stays:
    expect(screen.getByText('Served ✓')).toBeInTheDocument();
  });

  it('row overflow menu opens the Cancel order modal', async () => {
    render(<OrdersPage />);
    await screen.findByText(/ORD-0001/);
    const menuButtons = screen.getAllByLabelText('More actions');
    expect(menuButtons.length).toBeGreaterThan(0);
    fireEvent.click(menuButtons[0]);
    fireEvent.click(screen.getByRole('menuitem', { name: /cancel order/i }));
    expect(screen.getByText('Cancel this order?')).toBeInTheDocument();
  });
});
