// client/src/pages/owner/__tests__/orderDetailCancelOrderCaptainGate.test.jsx
//
// A captain runs the floor, not the books — server gate is requireOrderCancel
// (auth.middleware.js). This mirrors orderDetailCancelOrder.test.jsx's fixtures
// but with role: 'captain', so it needs its own vi.mock of the auth store.

import { render, screen } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../api/axiosInstance.js', () => ({
  default: {
    get: vi.fn(() => Promise.resolve({ data: {} })),
    post: vi.fn(() => Promise.resolve({ data: { message: 'Order cancelled', order: {} } })),
    patch: vi.fn(() => Promise.resolve({ data: {} })),
  },
}));

vi.mock('../../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ user: { restaurantId: 'r1', role: 'captain' } }),
}));

vi.mock('../../../context/RestaurantContext.jsx', () => ({
  useRestaurant: () => ({ _id: 'r1', segment: 'restro', settings: { printerType: 'none' }, plan: { tier: 'growth', isActive: true }, flags: {}, integrations: {} }),
}));

import OrderDetailDrawer from '../OrderDetailDrawer.jsx';

const baseItems = [{ _id: 'i1', name: 'Paneer Tikka', quantity: 1, price: 150, billAdjustment: { voided: false } }];

const UNPAID_ORDER = {
  _id: 'ord1', orderNumber: 'ORD-0001', orderType: 'dine_in', tableType: 'dine_in', tableNumber: 3,
  status: 'received', payment: { status: 'unpaid' }, customerName: 'Ravi', total: 150, subtotal: 150,
  items: baseItems, createdAt: new Date().toISOString(),
};

function renderDrawer(order) {
  return render(
    <OrderDetailDrawer
      order={order}
      onClose={vi.fn()}
      onStatusUpdate={vi.fn()}
      onAssignRider={vi.fn()}
      riders={[]}
      printerActions={null}
    />
  );
}

describe('OrderDetailDrawer — captain cannot cancel', () => {
  beforeEach(() => vi.clearAllMocks());

  it('shows no "Cancel order" button for a non-terminal order', () => {
    renderDrawer(UNPAID_ORDER);
    expect(screen.queryByRole('button', { name: /cancel order/i })).not.toBeInTheDocument();
  });

  it('shows no per-item Cancel control', () => {
    renderDrawer(UNPAID_ORDER);
    expect(screen.queryByLabelText(/cancel item/i)).not.toBeInTheDocument();
  });
});
