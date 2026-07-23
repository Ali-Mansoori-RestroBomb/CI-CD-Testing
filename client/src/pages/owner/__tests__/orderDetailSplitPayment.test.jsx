// client/src/pages/owner/__tests__/orderDetailSplitPayment.test.jsx
//
// OrderDetailDrawer shows the real split-tender breakdown (Cash ₹X · UPI ₹Y)
// instead of the bare "manual" the top-level paymentMethod collapses to.

import { render, screen } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';

vi.mock('../../../api/axiosInstance.js', () => ({
  default: {
    get: vi.fn(() => Promise.resolve({ data: {} })),
    post: vi.fn(() => Promise.resolve({ data: { order: {} } })),
    patch: vi.fn(() => Promise.resolve({ data: {} })),
  },
}));

vi.mock('../../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ user: { restaurantId: 'r1', role: 'owner' } }),
}));

vi.mock('../../../context/RestaurantContext.jsx', () => ({
  useRestaurant: () => ({
    _id: 'r1', segment: 'restro', settings: { printerType: 'none' },
    plan: { tier: 'growth', isActive: true, features: [] }, flags: {}, integrations: {},
  }),
}));

import OrderDetailDrawer from '../OrderDetailDrawer.jsx';

function renderDrawer(order) {
  return render(
    <OrderDetailDrawer order={order} onClose={vi.fn()} onStatusUpdate={vi.fn()}
      onAssignRider={vi.fn()} riders={[]} printerActions={null} />
  );
}

const base = {
  _id: 'o1', orderNumber: 'ORD-224', orderType: 'counter', tableType: 'counter',
  status: 'served', createdAt: new Date().toISOString(),
  items: [{ _id: 'i1', name: 'Classic Cold Coffee', quantity: 2, price: 49, billAdjustment: { voided: false } }],
  subtotal: 318, total: 247,
};

describe('OrderDetailDrawer — split payment', () => {
  it('renders Split with a Cash and UPI line for a split-tender bill', () => {
    renderDrawer({
      ...base,
      paymentMethod: 'manual',
      payment: { status: 'paid', split: [{ method: 'cash', amount: 100 }, { method: 'upi', amount: 147 }] },
    });
    expect(screen.getByText('Split')).toBeTruthy();
    expect(screen.getByText('Cash')).toBeTruthy();
    expect(screen.getByText('₹100')).toBeTruthy();
    expect(screen.getByText('UPI')).toBeTruthy();
    expect(screen.getByText('₹147')).toBeTruthy();
    // The bare "Manual" must NOT appear as the method for a split.
    expect(screen.queryByText('Manual')).toBeNull();
  });

  it('a plain manual (no split) shows as Cash, not Manual', () => {
    renderDrawer({ ...base, total: 98, paymentMethod: 'manual', payment: { status: 'paid' } });
    expect(screen.getByText('Cash')).toBeTruthy();
    expect(screen.queryByText('Manual')).toBeNull();
    expect(screen.queryByText('Split')).toBeNull();
  });
});
