// client/src/pages/owner/__tests__/orderDetailVoidItem.test.jsx
//
// TDD for Task 2: per-item Cancel/void in OrderDetailDrawer.
//
// RED phase: Cancel controls + voided-line rendering don't exist yet.
// GREEN phase: after implementing voidOrderItem + drawer UI.

import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

// ── Module mocks ─────────────────────────────────────────────────────────────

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
    _id: 'r1',
    segment: 'restro',
    settings: { printerType: 'none' },
    plan: { tier: 'growth', isActive: true, features: [] },
    flags: {},
    integrations: {},
  }),
}));

// ── Import after mocks ────────────────────────────────────────────────────────

import axios from '../../../api/axiosInstance.js';
import OrderDetailDrawer from '../OrderDetailDrawer.jsx';

// ── Fixtures ─────────────────────────────────────────────────────────────────

const ITEM_A = {
  _id: 'item_a',
  name: 'Paneer Tikka',
  quantity: 2,
  price: 150,
  billAdjustment: { voided: false },
};

const ITEM_B = {
  _id: 'item_b',
  name: 'Dal Makhani',
  quantity: 1,
  price: 200,
  billAdjustment: { voided: true, voidReason: 'cancelled', voidedAt: new Date().toISOString() },
};

const UNPAID_ORDER = {
  _id: 'ord1',
  orderNumber: 'ORD-0001',
  orderType: 'dine_in',
  tableType: 'dine_in',
  tableNumber: 3,
  status: 'received',
  payment: { status: 'unpaid' },
  customerName: 'Ravi',
  total: 300,
  subtotal: 300,
  items: [ITEM_A, ITEM_B],
  createdAt: new Date().toISOString(),
};

const PAID_ORDER = {
  ...UNPAID_ORDER,
  _id: 'ord2',
  orderNumber: 'ORD-0002',
  payment: { status: 'paid' },
  items: [
    { ...ITEM_A, _id: 'item_c', billAdjustment: { voided: false } },
    { ...ITEM_B, _id: 'item_d', billAdjustment: { voided: false } },
  ],
};

// ── Helpers ───────────────────────────────────────────────────────────────────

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

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('OrderDetailDrawer — per-item cancel/void', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('non-voided items', () => {
    it('renders a Cancel control for each non-voided item', () => {
      renderDrawer(UNPAID_ORDER);
      // ITEM_A is not voided → should have a cancel button
      const cancelBtns = screen.getAllByRole('button', { name: /cancel item/i });
      // Only ITEM_A is non-voided; ITEM_B is voided
      expect(cancelBtns).toHaveLength(1);
    });

    it('shows a reason dropdown after clicking the Cancel control', () => {
      renderDrawer(UNPAID_ORDER);
      const cancelBtn = screen.getByRole('button', { name: /cancel item/i });
      fireEvent.click(cancelBtn);
      // Reason dropdown/select should appear
      expect(screen.getByRole('combobox', { name: /reason/i })).toBeInTheDocument();
    });

    it('calls voidOrderItem with the correct endpoint + body on confirm (unpaid order)', async () => {
      axios.post.mockResolvedValue({
        data: { order: { ...UNPAID_ORDER, items: [{ ...ITEM_A, billAdjustment: { voided: true } }, ITEM_B] } },
      });

      renderDrawer(UNPAID_ORDER);

      // Click cancel on item A
      fireEvent.click(screen.getByRole('button', { name: /cancel item/i }));

      // Select a reason
      const reasonSelect = screen.getByRole('combobox', { name: /reason/i });
      fireEvent.change(reasonSelect, { target: { value: 'wrong_qty' } });

      // Confirm void
      fireEvent.click(screen.getByRole('button', { name: /confirm cancel/i }));

      await waitFor(() =>
        expect(axios.post).toHaveBeenCalledWith(
          '/restaurants/r1/orders/ord1/items/item_a/cancel',
          expect.objectContaining({ reason: 'wrong_qty' })
        )
      );
    });

    it('does NOT require a password for an unpaid order', async () => {
      axios.post.mockResolvedValue({ data: { order: UNPAID_ORDER } });
      renderDrawer(UNPAID_ORDER);

      fireEvent.click(screen.getByRole('button', { name: /cancel item/i }));
      const reasonSelect = screen.getByRole('combobox', { name: /reason/i });
      fireEvent.change(reasonSelect, { target: { value: 'cancelled' } });

      // No password field should be present for unpaid
      expect(screen.queryByLabelText(/password/i)).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: /confirm cancel/i }));
      await waitFor(() => expect(axios.post).toHaveBeenCalledTimes(1));
    });
  });

  describe('paid order — password required', () => {
    it('shows a password field when order.payment.status === "paid"', () => {
      renderDrawer(PAID_ORDER);
      const cancelBtns = screen.getAllByRole('button', { name: /cancel item/i });
      fireEvent.click(cancelBtns[0]);

      const reasonSelect = screen.getByRole('combobox', { name: /reason/i });
      fireEvent.change(reasonSelect, { target: { value: 'cancelled' } });

      // Password field appears for settled orders
      expect(screen.getByLabelText(/password/i)).toBeInTheDocument();
    });

    it('sends password in request body for a settled order', async () => {
      axios.post.mockResolvedValue({ data: { order: PAID_ORDER } });
      renderDrawer(PAID_ORDER);

      const cancelBtns = screen.getAllByRole('button', { name: /cancel item/i });
      fireEvent.click(cancelBtns[0]);

      fireEvent.change(screen.getByRole('combobox', { name: /reason/i }), {
        target: { value: 'customer_complaint' },
      });
      fireEvent.change(screen.getByLabelText(/password/i), {
        target: { value: 'secret123' },
      });

      fireEvent.click(screen.getByRole('button', { name: /confirm cancel/i }));

      await waitFor(() =>
        expect(axios.post).toHaveBeenCalledWith(
          '/restaurants/r1/orders/ord2/items/item_c/cancel',
          expect.objectContaining({ reason: 'customer_complaint', password: 'secret123' })
        )
      );
    });
  });

  describe('voided item rendering', () => {
    it('renders "Voided" tag for a voided item', () => {
      renderDrawer(UNPAID_ORDER);
      expect(screen.getByText(/voided/i)).toBeInTheDocument();
    });

    it('does NOT render a Cancel control for the voided item', () => {
      renderDrawer(UNPAID_ORDER);
      // Only 1 cancel button (for ITEM_A), not for ITEM_B which is voided
      const cancelBtns = screen.getAllByRole('button', { name: /cancel item/i });
      expect(cancelBtns).toHaveLength(1);
    });
  });

  describe('optional note', () => {
    it('includes reasonNote in body when provided', async () => {
      axios.post.mockResolvedValue({ data: { order: UNPAID_ORDER } });
      renderDrawer(UNPAID_ORDER);

      fireEvent.click(screen.getByRole('button', { name: /cancel item/i }));
      fireEvent.change(screen.getByRole('combobox', { name: /reason/i }), {
        target: { value: 'other' },
      });

      // Type a note
      const noteInput = screen.getByPlaceholderText(/note/i);
      fireEvent.change(noteInput, { target: { value: 'customer changed mind' } });

      fireEvent.click(screen.getByRole('button', { name: /confirm cancel/i }));

      await waitFor(() =>
        expect(axios.post).toHaveBeenCalledWith(
          '/restaurants/r1/orders/ord1/items/item_a/cancel',
          expect.objectContaining({ reason: 'other', reasonNote: 'customer changed mind' })
        )
      );
    });
  });
});
