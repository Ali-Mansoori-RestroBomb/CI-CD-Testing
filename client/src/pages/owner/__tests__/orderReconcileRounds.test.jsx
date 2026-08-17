// Editing a dine-in bill that spans several rounds.
//
// Reproduces Benne Podi token #415 (10 Aug 2026): one settled bill, three round-orders —
// ORD-1310 (Benne Garlic Roast, Benne Podi Masala Dose), ORD-1310-2 (Chikmagaluru Kaapi
// Ice Cream ₹150) and ORD-1310-3 (Hot Filter Kaapi). The ice cream was out of stock and
// had to come off the bill for a refund. Three attempts changed nothing: the Orders list
// merges the rounds into one row, so `order.items` spanned all three documents while
// `order._id` was only the FIRST round's, and the server looked for the ice cream's _id
// among round one's items, did not find it, and voided nothing.
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const { reconcileMock } = vi.hoisted(() => ({ reconcileMock: vi.fn() }));
vi.mock('../../../api/orders.js', () => ({ reconcileOrder: (...a) => reconcileMock(...a) }));
vi.mock('../../../api/axiosInstance.js', () => ({
  default: { get: vi.fn(() => Promise.resolve({ data: [] })) },
}));

import OrderReconcilePanel from '../OrderReconcilePanel.jsx';

const R1 = 'ord-1310';
const R2 = 'ord-1310-2';
const R3 = 'ord-1310-3';

// The merged row exactly as mergeDineInBySession builds it: first round's _id, items from
// every round, each tagged with the round it belongs to.
const mergedOrder = () => ({
  _id: R1,
  _isGroup: true,
  orderNumber: 'ORD-1310',
  orderType: 'dine_in',
  paymentMethod: 'upi',
  items: [
    { _id: 'i-garlic', _orderId: R1, menuItemId: 'm1', name: 'Benne Garlic Roast', price: 160, quantity: 1 },
    { _id: 'i-dose', _orderId: R1, menuItemId: 'm2', name: 'Benne Podi Masala Dose', price: 170, quantity: 1 },
    { _id: 'i-icecream', _orderId: R2, menuItemId: 'm3', name: 'Chikmagaluru Kaapi Ice Cream', price: 150, quantity: 1 },
    { _id: 'i-kaapi', _orderId: R3, menuItemId: 'm4', name: 'Hot Filter Kaapi', price: 60, quantity: 1 },
  ],
});

const renderPanel = (order = mergedOrder(), onSaved = vi.fn(), onCancel = vi.fn()) => {
  render(<OrderReconcilePanel restaurantId="r1" order={order} onSaved={onSaved} onCancel={onCancel} />);
  return { onSaved, onCancel };
};

const save = async () => {
  await userEvent.click(screen.getByRole('button', { name: /save changes|save/i }));
};

/** Remove the row whose label matches, via its Remove control. */
async function removeLine(name) {
  const row = screen.getByText(name).closest('div').parentElement;
  const btn = within(row).getByRole('button', { name: /remove/i });
  await userEvent.click(btn);
}

import { within } from '@testing-library/react';

beforeEach(() => {
  reconcileMock.mockReset();
  reconcileMock.mockResolvedValue({ order: { _id: R1 }, delta: { total: 0 } });
});

describe('editing a bill that spans rounds', () => {
  it('shows every item on the bill, not just the first round', () => {
    renderPanel();
    expect(screen.getByText('Benne Garlic Roast')).toBeInTheDocument();
    expect(screen.getByText('Chikmagaluru Kaapi Ice Cream')).toBeInTheDocument();
    expect(screen.getByText('Hot Filter Kaapi')).toBeInTheDocument();
  });

  it('sends the removal to the round that actually owns the item', async () => {
    renderPanel();
    await removeLine('Chikmagaluru Kaapi Ice Cream');
    await save();
    await waitFor(() => expect(reconcileMock).toHaveBeenCalled());

    // The ice cream lives on round 2 — that is the order that must be reconciled.
    const targets = reconcileMock.mock.calls.map((c) => c[1]);
    expect(targets).toContain(R2);
  });

  it('leaves the removed item out of the round it was sent to, so the server voids it', async () => {
    renderPanel();
    await removeLine('Chikmagaluru Kaapi Ice Cream');
    await save();
    await waitFor(() => expect(reconcileMock).toHaveBeenCalled());

    const call = reconcileMock.mock.calls.find((c) => c[1] === R2);
    // Round 2 held only the ice cream, so its surviving item list is empty. The server
    // voids any item of the target order absent from `items` — which is the whole point.
    expect(call[2].items.map((i) => i._id)).not.toContain('i-icecream');
  });

  it('never sends one round another round\'s items', async () => {
    // This is the dangerous direction: the server voids anything of the TARGET order that
    // is missing from the payload, so a round must only ever see its own lines.
    renderPanel();
    await removeLine('Chikmagaluru Kaapi Ice Cream');
    await save();
    await waitFor(() => expect(reconcileMock).toHaveBeenCalled());

    const byRound = { [R1]: ['i-garlic', 'i-dose'], [R2]: ['i-icecream'], [R3]: ['i-kaapi'] };
    for (const [, orderId, body] of reconcileMock.mock.calls) {
      for (const item of body.items.filter((i) => i._id)) {
        expect(byRound[orderId]).toContain(item._id);
      }
    }
  });

  it('does not touch rounds that did not change', async () => {
    // Reconciling an untouched round is not free: ORD-1310 went from ₹346.50 to ₹347 on a
    // save that changed nothing else, purely from recomputing the total.
    renderPanel();
    await removeLine('Chikmagaluru Kaapi Ice Cream');
    await save();
    await waitFor(() => expect(reconcileMock).toHaveBeenCalled());

    const targets = reconcileMock.mock.calls.map((c) => c[1]);
    expect(targets).not.toContain(R1);
    expect(targets).not.toContain(R3);
  });

  it('saves nothing at all when nothing was edited', async () => {
    const { onCancel } = renderPanel();
    await save();
    await waitFor(() => expect(onCancel).toHaveBeenCalled());
    expect(reconcileMock).not.toHaveBeenCalled();
  });

  it('still works for a single-round bill', async () => {
    const single = {
      _id: 'ord-solo', orderNumber: 'ORD-2000', orderType: 'counter', paymentMethod: 'cash',
      items: [
        { _id: 'a', menuItemId: 'm1', name: 'Filter Kaapi', price: 60, quantity: 1 },
        { _id: 'b', menuItemId: 'm2', name: 'Vada', price: 40, quantity: 1 },
      ],
    };
    renderPanel(single);
    await removeLine('Vada');
    await save();
    await waitFor(() => expect(reconcileMock).toHaveBeenCalledTimes(1));
    expect(reconcileMock.mock.calls[0][1]).toBe('ord-solo');
    expect(reconcileMock.mock.calls[0][2].items.map((i) => i._id)).toEqual(['a']);
  });
});
