// client/src/pages/owner/__tests__/orderDetailCancelOrder.test.jsx
//
// Whole-order Cancel in OrderDetailDrawer (the Orders page), with the settled-
// password gate — mirrors the Fast POS cancel + the per-item void pattern.

import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../api/axiosInstance.js', () => ({
  default: {
    get: vi.fn(() => Promise.resolve({ data: {} })),
    post: vi.fn(() => Promise.resolve({ data: { message: 'Order cancelled', order: {} } })),
    patch: vi.fn(() => Promise.resolve({ data: {} })),
  },
}));

vi.mock('../../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ user: { restaurantId: 'r1', role: 'owner' } }),
}));

vi.mock('../../../context/RestaurantContext.jsx', () => ({
  useRestaurant: () => ({ _id: 'r1', segment: 'restro', settings: { printerType: 'none' }, plan: { tier: 'growth', isActive: true }, flags: {}, integrations: {} }),
}));

import axios from '../../../api/axiosInstance.js';
import OrderDetailDrawer from '../OrderDetailDrawer.jsx';

const baseItems = [{ _id: 'i1', name: 'Paneer Tikka', quantity: 1, price: 150, billAdjustment: { voided: false } }];

const UNPAID_ORDER = {
  _id: 'ord1', orderNumber: 'ORD-0001', orderType: 'dine_in', tableType: 'dine_in', tableNumber: 3,
  status: 'received', payment: { status: 'unpaid' }, customerName: 'Ravi', total: 150, subtotal: 150,
  items: baseItems, createdAt: new Date().toISOString(),
};
const PAID_ORDER = { ...UNPAID_ORDER, _id: 'ord2', payment: { status: 'paid' } };
const SERVED_ORDER = { ...UNPAID_ORDER, _id: 'ord3', status: 'served' };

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

const trigger = () => screen.getByRole('button', { name: /cancel order/i });

describe('OrderDetailDrawer — whole-order cancel', () => {
  beforeEach(() => vi.clearAllMocks());

  it('shows a "Cancel order" button for a non-terminal order', () => {
    renderDrawer(UNPAID_ORDER);
    expect(trigger()).toBeInTheDocument();
  });

  // Served/delivered orders CAN be cancelled (post-settle refund flow, password-gated
  // server-side) — only truly terminal states hide the button.
  it('still shows "Cancel order" for a served order (post-settle refund flow)', () => {
    renderDrawer(SERVED_ORDER);
    expect(trigger()).toBeInTheDocument();
  });

  it('does NOT show "Cancel order" for a cancelled order', () => {
    renderDrawer({ ...UNPAID_ORDER, _id: 'ord4', status: 'cancelled' });
    expect(screen.queryByRole('button', { name: /cancel order/i })).not.toBeInTheDocument();
  });

  it('opens a confirm dialog and, on an unpaid order, cancels without a password', async () => {
    axios.post.mockResolvedValue({ data: { message: 'Order cancelled', order: { ...UNPAID_ORDER, status: 'cancelled' } } });
    const onStatusUpdate = vi.fn();
    const onClose = vi.fn();
    renderDrawer(UNPAID_ORDER, { onStatusUpdate, onClose });

    fireEvent.click(trigger());
    const dialog = screen.getByRole('dialog');
    // No password field for an unpaid order
    expect(within(dialog).queryByLabelText(/password/i)).not.toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText(/reason/i), { target: { value: 'customer left' } });
    fireEvent.click(within(dialog).getByRole('button', { name: /confirm cancel/i }));

    await waitFor(() =>
      expect(axios.post).toHaveBeenCalledWith(
        '/restaurants/r1/orders/ord1/cancel',
        expect.objectContaining({ reason: 'customer left' })
      )
    );
    await waitFor(() => expect(onStatusUpdate).toHaveBeenCalledWith('ord1', 'cancelled'));
    expect(onClose).toHaveBeenCalled();
  });

  it('shows a password field for a paid order and sends it', async () => {
    axios.post.mockResolvedValue({ data: { message: 'Order cancelled', order: { ...PAID_ORDER, status: 'cancelled' } } });
    renderDrawer(PAID_ORDER);

    fireEvent.click(trigger());
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByLabelText(/password/i)).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText(/password/i), { target: { value: 'secret123' } });
    fireEvent.click(within(dialog).getByRole('button', { name: /confirm cancel/i }));

    await waitFor(() =>
      expect(axios.post).toHaveBeenCalledWith(
        '/restaurants/r1/orders/ord2/cancel',
        expect.objectContaining({ password: 'secret123' })
      )
    );
  });

  it('reveals the password field reactively when the server responds 403 (session-settled)', async () => {
    const err403 = Object.assign(new Error('Forbidden'), { response: { status: 403, data: { error: 'Password required' } } });
    axios.post.mockRejectedValueOnce(err403);
    renderDrawer(UNPAID_ORDER);

    fireEvent.click(trigger());
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).queryByLabelText(/password/i)).not.toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: /confirm cancel/i }));

    await waitFor(() => expect(within(screen.getByRole('dialog')).getByLabelText(/password/i)).toBeInTheDocument());
    expect(screen.getByText(/settled.*enter your password/i)).toBeInTheDocument();
  });
});
