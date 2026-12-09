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

  describe('refund on a settled order (BUG-004)', () => {
    it('does not show the refund checkbox for an unpaid order', () => {
      renderDrawer(UNPAID_ORDER);
      fireEvent.click(screen.getByRole('button', { name: /cancel item/i }));
      expect(screen.queryByText(/refund this item/i)).not.toBeInTheDocument();
    });

    it('omits refund from the body when the checkbox is left unchecked (plain void)', async () => {
      axios.post.mockResolvedValue({ data: { order: PAID_ORDER } });
      renderDrawer(PAID_ORDER);

      fireEvent.click(screen.getAllByRole('button', { name: /cancel item/i })[0]);
      fireEvent.change(screen.getByLabelText(/password/i), { target: { value: 'secret123' } });
      fireEvent.click(screen.getByRole('button', { name: /confirm cancel/i }));

      await waitFor(() => expect(axios.post).toHaveBeenCalled());
      const [, body] = axios.post.mock.calls[0];
      expect(body).not.toHaveProperty('refund');
    });

    it('sends refund:true when the checkbox is checked', async () => {
      axios.post.mockResolvedValue({ data: { order: PAID_ORDER } });
      renderDrawer(PAID_ORDER);

      fireEvent.click(screen.getAllByRole('button', { name: /cancel item/i })[0]);
      fireEvent.change(screen.getByLabelText(/password/i), { target: { value: 'secret123' } });
      fireEvent.click(screen.getByText(/refund this item/i));
      fireEvent.click(screen.getByRole('button', { name: /confirm cancel/i }));

      await waitFor(() =>
        expect(axios.post).toHaveBeenCalledWith(
          '/restaurants/r1/orders/ord2/items/item_c/cancel',
          expect.objectContaining({ password: 'secret123', refund: true })
        )
      );
    });

    it('on REFUND_ROLE_REQUIRED, unchecks the box and shows the server message', async () => {
      const err403 = Object.assign(new Error('Forbidden'), {
        response: { status: 403, data: { error: 'Only a manager or higher can approve a refund. Void without a refund, or ask a manager.', code: 'REFUND_ROLE_REQUIRED' } },
      });
      axios.post.mockRejectedValueOnce(err403);
      renderDrawer(PAID_ORDER);

      fireEvent.click(screen.getAllByRole('button', { name: /cancel item/i })[0]);
      fireEvent.change(screen.getByLabelText(/password/i), { target: { value: 'secret123' } });
      const checkbox = screen.getByText(/refund this item/i).closest('label').querySelector('input');
      fireEvent.click(checkbox);
      expect(checkbox.checked).toBe(true);
      fireEvent.click(screen.getByRole('button', { name: /confirm cancel/i }));

      await waitFor(() => expect(screen.getByText(/manager or higher can approve/i)).toBeInTheDocument());
      expect(checkbox.checked).toBe(false);
      // Password field must NOT be forced to reappear/reset by this error path —
      // it's a role problem, not a settled/password problem.
      expect(screen.getByLabelText(/password/i)).toBeInTheDocument();
    });
  });

  describe('UI updates immediately after a successful void', () => {
    it('the voided line shows as Voided without reopening the drawer', async () => {
      // Server confirms the void — the drawer must render the returned order,
      // not clobber it back to the stale prop copy.
      axios.post.mockResolvedValue({
        data: { order: { ...UNPAID_ORDER, items: [{ ...ITEM_A, billAdjustment: { voided: true, voidReason: 'wrong_qty' } }, ITEM_B] } },
      });
      renderDrawer(UNPAID_ORDER);
      expect(screen.getAllByText(/voided/i)).toHaveLength(1); // only ITEM_B so far

      fireEvent.click(screen.getByRole('button', { name: /cancel item/i }));
      fireEvent.change(screen.getByRole('combobox', { name: /reason/i }), { target: { value: 'wrong_qty' } });
      fireEvent.click(screen.getByRole('button', { name: /confirm cancel/i }));

      await waitFor(() => expect(screen.getAllByText(/voided/i)).toHaveLength(2));
      expect(screen.queryByRole('button', { name: /cancel item/i })).not.toBeInTheDocument();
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

    it('note input has an aria-label', () => {
      renderDrawer(UNPAID_ORDER);
      fireEvent.click(screen.getByRole('button', { name: /cancel item/i }));
      expect(screen.getByRole('textbox', { name: /cancellation note/i })).toBeInTheDocument();
    });
  });

  describe('session-settled order — reactive 403 password reveal', () => {
    // This fixture simulates an order whose own payment is unpaid but whose
    // session is paid — the client does not know this upfront, the server
    // responds 403, and the form must reveal the password field reactively.
    const SESSION_SETTLED_ORDER = {
      ...UNPAID_ORDER,
      _id: 'ord3',
      orderNumber: 'ORD-0003',
      payment: { status: 'unpaid' },
      items: [{ ...ITEM_A, _id: 'item_e', billAdjustment: { voided: false } }],
    };

    it('reveals the password field when the server responds 403', async () => {
      const err403 = Object.assign(new Error('Forbidden'), {
        response: { status: 403, data: { error: 'Password required' } },
      });
      axios.post.mockRejectedValueOnce(err403);

      renderDrawer(SESSION_SETTLED_ORDER);
      fireEvent.click(screen.getByRole('button', { name: /cancel item/i }));

      // No password field yet — order looks unpaid
      expect(screen.queryByLabelText(/password/i)).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: /confirm cancel/i }));

      // After 403 the password field should appear
      await waitFor(() =>
        expect(screen.getByLabelText(/password/i)).toBeInTheDocument()
      );

      // And a helpful message is shown
      expect(screen.getByText(/settled.*enter your password/i)).toBeInTheDocument();
    });

    it('re-submits with the password after 403 reveal', async () => {
      const err403 = Object.assign(new Error('Forbidden'), {
        response: { status: 403, data: { error: 'Password required' } },
      });
      // First call → 403, second call → success
      axios.post
        .mockRejectedValueOnce(err403)
        .mockResolvedValueOnce({ data: { order: SESSION_SETTLED_ORDER } });

      renderDrawer(SESSION_SETTLED_ORDER);
      fireEvent.click(screen.getByRole('button', { name: /cancel item/i }));

      // First submit — no password → 403
      fireEvent.click(screen.getByRole('button', { name: /confirm cancel/i }));

      // Wait for password field to appear
      await waitFor(() => expect(screen.getByLabelText(/password/i)).toBeInTheDocument());

      // Enter password and re-submit
      fireEvent.change(screen.getByLabelText(/password/i), { target: { value: 'mypassword' } });
      fireEvent.click(screen.getByRole('button', { name: /confirm cancel/i }));

      await waitFor(() =>
        expect(axios.post).toHaveBeenCalledWith(
          '/restaurants/r1/orders/ord3/items/item_e/cancel',
          expect.objectContaining({ password: 'mypassword' })
        )
      );
      // Two calls total
      expect(axios.post).toHaveBeenCalledTimes(2);
    });

    it('keeps password field visible and shows error on 401 wrong password', async () => {
      const err403 = Object.assign(new Error('Forbidden'), {
        response: { status: 403, data: { error: 'Password required' } },
      });
      const err401 = Object.assign(new Error('Unauthorized'), {
        response: { status: 401, data: { error: 'Incorrect password' } },
      });
      // 403 → reveal, then 401 on second attempt
      axios.post.mockRejectedValueOnce(err403).mockRejectedValueOnce(err401);

      renderDrawer(SESSION_SETTLED_ORDER);
      fireEvent.click(screen.getByRole('button', { name: /cancel item/i }));

      // First submit
      fireEvent.click(screen.getByRole('button', { name: /confirm cancel/i }));
      await waitFor(() => expect(screen.getByLabelText(/password/i)).toBeInTheDocument());

      // Enter wrong password
      fireEvent.change(screen.getByLabelText(/password/i), { target: { value: 'wrong' } });
      fireEvent.click(screen.getByRole('button', { name: /confirm cancel/i }));

      // Password field stays, 401 message shown
      await waitFor(() => expect(screen.getByText(/incorrect password/i)).toBeInTheDocument());
      expect(screen.getByLabelText(/password/i)).toBeInTheDocument();
    });
  });
});

describe('OrderDetailDrawer — item consolidation', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  const eb = (id, mods = []) => ({
    _id: id, name: 'Eggs Benedict', price: 320, quantity: 1,
    selectedModifiers: mods, billAdjustment: { voided: false },
  });
  const order = (items) => ({ _id: 'ord1', orderNumber: 'ORD-1', status: 'preparing', orderType: 'dine_in', items });

  it('merges identical items into one Nx line', () => {
    renderDrawer(order([eb('a'), eb('b'), eb('c')]));
    expect(screen.getByText('3x Eggs Benedict')).toBeInTheDocument();
    expect(screen.queryByText('1x Eggs Benedict')).not.toBeInTheDocument();
  });

  it('keeps an item with a different modifier (Jain) as its own line', () => {
    renderDrawer(order([eb('a'), eb('b'), eb('c', [{ label: 'Jain' }])]));
    expect(screen.getByText('2x Eggs Benedict')).toBeInTheDocument();
    expect(screen.getByText('1x Eggs Benedict')).toBeInTheDocument();
    expect(screen.getByText('Jain')).toBeInTheDocument();
  });
});
