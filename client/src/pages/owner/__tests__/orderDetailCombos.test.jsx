// client/src/pages/owner/__tests__/orderDetailCombos.test.jsx
//
// OrderDetailDrawer renders one line per auto-applied combo (order.appliedCombos)
// and the generic "Discount" line only for the non-combo remainder.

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

const baseOrder = {
  _id: 'o1', orderNumber: 'ORD-1', orderType: 'counter', tableType: 'counter',
  status: 'served', payment: { status: 'paid' }, createdAt: new Date().toISOString(),
  items: [
    { _id: 'i1', name: 'Tomato Pizza', quantity: 1, price: 110, billAdjustment: { voided: false } },
    { _id: 'i2', name: 'Corn Pizza', quantity: 1, price: 110, billAdjustment: { voided: false } },
    { _id: 'i3', name: 'Capsicum Pizza', quantity: 1, price: 110, billAdjustment: { voided: false } },
    { _id: 'i4', name: 'Onion Pizza', quantity: 1, price: 110, billAdjustment: { voided: false } },
  ],
  subtotal: 440,
};

describe('OrderDetailDrawer — combo lines', () => {
  it('renders a line per applied combo, no separate Discount line when combo-only', () => {
    renderDrawer({
      ...baseOrder,
      total: 299,
      discountAmount: 141,
      appliedCombos: [{ offerId: 'c1', label: '4 Pizza Combo', comboPrice: 299, sets: 1, discountAmount: 141 }],
    });
    expect(screen.getByText('4 Pizza Combo')).toBeTruthy();
    expect(screen.getByText('-₹141')).toBeTruthy();
    // No generic "Discount (...)" line since the whole discount is the combo.
    expect(screen.queryByText(/Discount \(/)).toBeNull();
  });

  it('shows combo line AND a Discount line for the non-combo manual remainder', () => {
    renderDrawer({
      ...baseOrder,
      total: 269,
      discountAmount: 171, // 141 combo + 30 manual
      appliedCombos: [{ offerId: 'c1', label: '4 Pizza Combo', comboPrice: 299, sets: 1, discountAmount: 141 }],
      appliedOffer: { offerId: 'o2', label: '10% off', discountAmount: 30 },
    });
    expect(screen.getByText('4 Pizza Combo')).toBeTruthy();
    expect(screen.getByText('-₹141')).toBeTruthy();
    expect(screen.getByText(/Discount \(10% off\)/)).toBeTruthy();
    expect(screen.getByText('-₹30')).toBeTruthy();
  });
});
