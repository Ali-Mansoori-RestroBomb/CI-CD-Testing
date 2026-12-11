// Orders page — "Any method" filter (how the bill was tendered).
// Picking a method must reach the API as ?paymentMethod=… and surface a clearable chip.

import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('qrcode.react', () => ({ QRCodeSVG: (p) => <svg data-testid="upi-qr" {...p} /> }));

const ORDERS = [
  { _id: 'o1', orderNumber: 'ORD-0001', status: 'served', orderType: 'counter', total: 100, items: [{ name: 'Tea', quantity: 1 }], createdAt: new Date().toISOString() },
];

const get = vi.fn((url) => {
  if (url.includes('/orders/summary')) return Promise.resolve({ data: {} });
  if (url.includes('/riders')) return Promise.resolve({ data: { riders: [] } });
  if (url.includes('/orders')) return Promise.resolve({ data: { orders: ORDERS, total: ORDERS.length } });
  return Promise.resolve({ data: {} });
});

vi.mock('../../../api/axiosInstance.js', () => ({
  default: {
    get: (...a) => get(...a),
    post: vi.fn(() => Promise.resolve({ data: {} })),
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

const ordersParams = () => {
  const call = [...get.mock.calls].reverse().find(([url]) => url.includes('/orders') && !url.includes('summary'));
  return call?.[1]?.params || {};
};

beforeEach(() => { get.mockClear(); });

describe('OrdersPage — payment method filter', () => {
  it('offers every tender method and defaults to no method filter', async () => {
    render(<OrdersPage />);
    const select = await screen.findByLabelText('Payment method');
    expect(select.value).toBe('');
    expect([...select.options].map((o) => o.textContent))
      .toEqual(['Any method', 'Cash', 'UPI', 'Card', 'Online']);
    await waitFor(() => expect(ordersParams().paymentMethod).toBeUndefined());
  });

  it('sends the chosen method to the API and shows a clearable chip', async () => {
    render(<OrdersPage />);
    const select = await screen.findByLabelText('Payment method');

    fireEvent.change(select, { target: { value: 'upi' } });
    await waitFor(() => expect(ordersParams().paymentMethod).toBe('upi'));

    // the chip's own remove button — "UPI" also appears as an <option>
    const remove = await screen.findByLabelText('Remove UPI filter');
    fireEvent.click(remove);
    await waitFor(() => expect(ordersParams().paymentMethod).toBeUndefined());
    expect(select.value).toBe('');
  });

  it('keeps the paid/unpaid filter independent of the method filter', async () => {
    render(<OrdersPage />);
    const method = await screen.findByLabelText('Payment method');
    const payment = await screen.findByLabelText('Payment');

    fireEvent.change(payment, { target: { value: 'paid' } });
    fireEvent.change(method, { target: { value: 'cash' } });

    await waitFor(() => {
      const p = ordersParams();
      expect(p.paymentStatus).toBe('paid');
      expect(p.paymentMethod).toBe('cash');
    });
  });
});
