/**
 * Task 3 TDD: per-item Cancel control in RunningOrderSheet.
 *
 * Items must carry orderId + itemId (threaded from SpotMapPage bill fetch).
 * Voided items render struck-through with no Cancel control.
 * Non-voided items have a Cancel (x) button that expands an inline form.
 * Submitting the form calls voidOrderItem -> axios.post(.../orders/<oid>/items/<itemId>/cancel).
 *
 * Task 3b: on a successful void, onItemsChanged is called (sheet stays open),
 * NOT onClose.
 */
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../../api/axiosInstance.js', () => ({
  default: {
    post: vi.fn(() => Promise.resolve({ data: { ok: true, order: { items: [] } } })),
    get:  vi.fn(() => Promise.resolve({ data: [] })),
  },
}));

import axios from '../../../../api/axiosInstance.js';
import RunningOrderSheet from '../RunningOrderSheet.jsx';

const RID = 'r1';

// Table whose items carry orderId + itemId — the shape SpotMapPage will produce
// after the bill-mapping thread.
const table = {
  tableId:              't10',
  tableNumber:          10,
  status:               'preparing',
  runningTotal:         430,
  customerName:         'Priya',
  orderId:              'order-AAA',          // for whole-order cancel (existing)
  sessionPaymentStatus: 'unpaid',
  items: [
    {
      name:     'Masala Chai',
      quantity: 2,
      price:    60,
      lineTotal: 120,
      orderId:  'order-AAA',
      itemId:   'item-111',
      voided:   false,
    },
    {
      name:     'Croissant',
      quantity: 1,
      price:    90,
      lineTotal: 90,
      orderId:  'order-AAA',
      itemId:   'item-222',
      voided:   false,
    },
  ],
};

const tableWithVoidedItem = {
  ...table,
  items: [
    {
      name:     'Masala Chai',
      quantity: 2,
      price:    60,
      lineTotal: 120,
      orderId:  'order-AAA',
      itemId:   'item-111',
      voided:   true,   // already voided
    },
    {
      name:     'Croissant',
      quantity: 1,
      price:    90,
      lineTotal: 90,
      orderId:  'order-AAA',
      itemId:   'item-222',
      voided:   false,
    },
  ],
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe('RunningOrderSheet — per-item void', () => {
  it('shows a Cancel control for each non-voided item', () => {
    render(
      <RunningOrderSheet
        table={table}
        restaurantId={RID}
        onAddItems={() => {}}
        onBill={() => {}}
        onClose={() => {}}
      />
    );
    // Two non-voided items -> two Cancel controls (aria-label "Cancel item")
    const cancelBtns = screen.getAllByRole('button', { name: /cancel item/i });
    expect(cancelBtns).toHaveLength(2);
  });

  it('does NOT show a Cancel control for a voided item; renders it struck-through', () => {
    render(
      <RunningOrderSheet
        table={tableWithVoidedItem}
        restaurantId={RID}
        onAddItems={() => {}}
        onBill={() => {}}
        onClose={() => {}}
      />
    );
    // Only one non-voided item -> one Cancel control
    const cancelBtns = screen.getAllByRole('button', { name: /cancel item/i });
    expect(cancelBtns).toHaveLength(1);

    // Voided item name should be struck-through (line-through class or element)
    const voidedName = screen.getByText(/Masala Chai/i).closest('span') || screen.getByText(/Masala Chai/i);
    expect(voidedName.className).toMatch(/line-through/);
  });

  it('clicking Cancel reveals reason dropdown and Confirm button', () => {
    render(
      <RunningOrderSheet
        table={table}
        restaurantId={RID}
        onAddItems={() => {}}
        onBill={() => {}}
        onClose={() => {}}
      />
    );
    const [firstCancelBtn] = screen.getAllByRole('button', { name: /cancel item/i });
    fireEvent.click(firstCancelBtn);

    // Reason select should appear
    expect(screen.getByRole('combobox', { name: /reason/i })).toBeInTheDocument();
    // Confirm button should appear
    expect(screen.getByRole('button', { name: /confirm cancel/i })).toBeInTheDocument();
  });

  it('confirming a void calls axios.post to the items/cancel endpoint with reason', async () => {
    render(
      <RunningOrderSheet
        table={table}
        restaurantId={RID}
        onAddItems={() => {}}
        onBill={() => {}}
        onClose={() => {}}
      />
    );
    const [firstCancelBtn] = screen.getAllByRole('button', { name: /cancel item/i });
    fireEvent.click(firstCancelBtn);

    // Change reason
    const reasonSelect = screen.getByRole('combobox', { name: /reason/i });
    fireEvent.change(reasonSelect, { target: { value: 'wrong_qty' } });

    // Confirm
    fireEvent.click(screen.getByRole('button', { name: /confirm cancel/i }));

    await waitFor(() =>
      expect(axios.post).toHaveBeenCalledWith(
        `/restaurants/${RID}/orders/order-AAA/items/item-111/cancel`,
        expect.objectContaining({ reason: 'wrong_qty' })
      )
    );
  });

  it('on void success, calls onItemsChanged and NOT onClose — sheet stays open', async () => {
    const onClose = vi.fn();
    const onItemsChanged = vi.fn();

    render(
      <RunningOrderSheet
        table={table}
        restaurantId={RID}
        onAddItems={() => {}}
        onBill={() => {}}
        onClose={onClose}
        onItemsChanged={onItemsChanged}
      />
    );

    const [firstCancelBtn] = screen.getAllByRole('button', { name: /cancel item/i });
    fireEvent.click(firstCancelBtn);
    fireEvent.click(screen.getByRole('button', { name: /confirm cancel/i }));

    await waitFor(() => expect(onItemsChanged).toHaveBeenCalledTimes(1));
    expect(onClose).not.toHaveBeenCalled();
  });

  it('sheet remains rendered after a successful void', async () => {
    const onItemsChanged = vi.fn();

    render(
      <RunningOrderSheet
        table={table}
        restaurantId={RID}
        onAddItems={() => {}}
        onBill={() => {}}
        onClose={() => {}}
        onItemsChanged={onItemsChanged}
      />
    );

    const [firstCancelBtn] = screen.getAllByRole('button', { name: /cancel item/i });
    fireEvent.click(firstCancelBtn);
    fireEvent.click(screen.getByRole('button', { name: /confirm cancel/i }));

    await waitFor(() => expect(onItemsChanged).toHaveBeenCalledTimes(1));

    // Sheet should still be rendered — spot number still visible
    expect(screen.getByText(/Spot 10/i)).toBeInTheDocument();
    // Action buttons still present
    expect(screen.getByRole('button', { name: /add items/i })).toBeInTheDocument();
  });

  it('settled table — cancelling an item shows a password field', async () => {
    const settledTable = {
      ...table,
      sessionPaymentStatus: 'paid',
    };
    render(
      <RunningOrderSheet
        table={settledTable}
        restaurantId={RID}
        onAddItems={() => {}}
        onBill={() => {}}
        onClose={() => {}}
      />
    );
    const [firstCancelBtn] = screen.getAllByRole('button', { name: /cancel item/i });
    fireEvent.click(firstCancelBtn);

    // Password field should appear proactively for settled orders
    const pwdField = await screen.findByLabelText(/password/i);
    expect(pwdField).toBeInTheDocument();
  });

  it('on 403 response, reactively reveals password field for unsettled table', async () => {
    axios.post.mockRejectedValueOnce({
      response: { status: 403, data: { error: 'Password required' } },
    });

    render(
      <RunningOrderSheet
        table={table}   // unsettled — no password shown upfront
        restaurantId={RID}
        onAddItems={() => {}}
        onBill={() => {}}
        onClose={() => {}}
      />
    );
    const [firstCancelBtn] = screen.getAllByRole('button', { name: /cancel item/i });
    fireEvent.click(firstCancelBtn);

    // No password field yet (unsettled)
    expect(screen.queryByLabelText(/password/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /confirm cancel/i }));

    // After 403, password field should appear
    const pwdField = await screen.findByLabelText(/password/i);
    expect(pwdField).toBeInTheDocument();
  });

  describe('refund on a settled table (BUG-004)', () => {
    const settledTable = { ...table, sessionPaymentStatus: 'paid' };

    it('does not show the refund checkbox for an unsettled table', () => {
      render(
        <RunningOrderSheet table={table} restaurantId={RID} onAddItems={() => {}} onBill={() => {}} onClose={() => {}} />
      );
      fireEvent.click(screen.getAllByRole('button', { name: /cancel item/i })[0]);
      expect(screen.queryByText(/refund this item/i)).not.toBeInTheDocument();
    });

    it('sends refund:true when the checkbox is checked on a settled table', async () => {
      render(
        <RunningOrderSheet table={settledTable} restaurantId={RID} onAddItems={() => {}} onBill={() => {}} onClose={() => {}} />
      );
      fireEvent.click(screen.getAllByRole('button', { name: /cancel item/i })[0]);
      fireEvent.change(screen.getByLabelText(/password/i), { target: { value: 'secret123' } });
      fireEvent.click(screen.getByText(/refund this item/i));
      fireEvent.click(screen.getByRole('button', { name: /confirm cancel/i }));

      await waitFor(() =>
        expect(axios.post).toHaveBeenCalledWith(
          `/restaurants/${RID}/orders/order-AAA/items/item-111/cancel`,
          expect.objectContaining({ password: 'secret123', refund: true })
        )
      );
    });

    it('on REFUND_ROLE_REQUIRED, unchecks the box and shows the server message', async () => {
      axios.post.mockRejectedValueOnce({
        response: { status: 403, data: { error: 'Only a manager or higher can approve a refund. Void without a refund, or ask a manager.', code: 'REFUND_ROLE_REQUIRED' } },
      });
      render(
        <RunningOrderSheet table={settledTable} restaurantId={RID} onAddItems={() => {}} onBill={() => {}} onClose={() => {}} />
      );
      fireEvent.click(screen.getAllByRole('button', { name: /cancel item/i })[0]);
      fireEvent.change(screen.getByLabelText(/password/i), { target: { value: 'secret123' } });
      const checkbox = screen.getByText(/refund this item/i).closest('label').querySelector('input');
      fireEvent.click(checkbox);
      fireEvent.click(screen.getByRole('button', { name: /confirm cancel/i }));

      await waitFor(() => expect(screen.getByText(/manager or higher can approve/i)).toBeInTheDocument());
      expect(checkbox.checked).toBe(false);
    });
  });
});
