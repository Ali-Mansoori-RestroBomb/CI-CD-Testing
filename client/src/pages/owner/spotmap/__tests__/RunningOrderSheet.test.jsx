import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Mock axiosInstance so cancelOrder API calls are intercepted
vi.mock('../../../../api/axiosInstance.js', () => ({
  default: {
    post: vi.fn(() => Promise.resolve({ data: { ok: true } })),
    get: vi.fn(() => Promise.resolve({ data: [] })),
  },
}));

import axios from '../../../../api/axiosInstance.js';
import RunningOrderSheet from '../RunningOrderSheet.jsx';
import { RestaurantProvider } from '../../../../context/RestaurantContext.jsx';
import { useAuthStore } from '../../../../store/authStore.js';

const unsettledTable = {
  tableId: 't2',
  tableNumber: 2,
  status: 'preparing',
  runningTotal: 420,
  customerName: 'Ravi',
  orderId: 'order-abc',
  sessionPaymentStatus: 'unpaid',
  items: [
    { name: 'Lemonade', quantity: 2, price: 70, lineTotal: 140 },
    { name: 'Cold Coffee', quantity: 1, price: 120, lineTotal: 120 },
  ],
};

const settledTable = {
  ...unsettledTable,
  tableId: 't3',
  tableNumber: 3,
  sessionPaymentStatus: 'paid',
  orderId: 'order-def',
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe('RunningOrderSheet', () => {
  it('shows running total and Add items, fires onAddItems', () => {
    const onAddItems = vi.fn();
    render(<RunningOrderSheet table={unsettledTable} restaurantId="r1" onAddItems={onAddItems} onBill={() => {}} onClose={() => {}} />);
    expect(screen.getByText(/₹420/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /add items/i }));
    expect(onAddItems).toHaveBeenCalled();
  });

  it('shows the selected variant beside the item and extras in brackets below', () => {
    const table = {
      ...unsettledTable,
      items: [
        { name: 'Cappuccino', quantity: 1, price: 180, lineTotal: 180, menuItemId: 'm1', itemId: 'i1',
          variantLabel: 'Large', selectedModifiers: [{ label: 'Oat milk' }, { label: 'Extra shot' }] },
      ],
    };
    render(<RunningOrderSheet table={table} restaurantId="r1" onAddItems={() => {}} onBill={() => {}} onClose={() => {}} />);
    expect(screen.getByText(/Cappuccino/)).toBeInTheDocument();
    expect(screen.getByText(/Large/)).toBeInTheDocument();                 // variant beside the item
    expect(screen.getByText(/\(Oat milk, Extra shot\)/)).toBeInTheDocument(); // extras in brackets below
  });

  it('renders each item name and the grand total', () => {
    render(<RunningOrderSheet table={unsettledTable} restaurantId="r1" onAddItems={() => {}} onBill={() => {}} onClose={() => {}} />);
    expect(screen.getByText(/Lemonade/)).toBeInTheDocument();
    expect(screen.getByText(/Cold Coffee/)).toBeInTheDocument();
    // Grand total should appear (420)
    expect(screen.getByText(/Total/i)).toBeInTheDocument();
    expect(screen.getAllByText(/₹420/).length).toBeGreaterThan(0);
  });

  it('clicking Bill calls onBill', () => {
    const onBill = vi.fn();
    render(<RunningOrderSheet table={unsettledTable} restaurantId="r1" onAddItems={() => {}} onBill={onBill} onClose={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: /bill/i }));
    expect(onBill).toHaveBeenCalled();
  });

  it('Cancel order on unsettled order calls cancelOrder without password prompt', async () => {
    render(<RunningOrderSheet table={unsettledTable} restaurantId="r1" onAddItems={() => {}} onBill={() => {}} onClose={() => {}} />);
    const cancelBtn = screen.getByRole('button', { name: /cancel order/i });
    fireEvent.click(cancelBtn);
    // Should see a confirmation (reason input or confirm button) but NO password field
    await waitFor(() => expect(screen.queryByLabelText(/password/i)).not.toBeInTheDocument());
    // Confirm the cancel
    const confirmBtn = await screen.findByRole('button', { name: /confirm cancel/i });
    fireEvent.click(confirmBtn);
    await waitFor(() =>
      expect(axios.post).toHaveBeenCalledWith(
        '/restaurants/r1/orders/order-abc/cancel',
        expect.objectContaining({ reason: expect.any(String) })
      )
    );
  });

  it('Cancel order cancels EVERY order round when the spot spans multiple orders', async () => {
    const multiOrderTable = {
      ...unsettledTable,
      tableId: 't4',
      orderId: 'order-1',
      items: [
        { name: 'Momo', quantity: 2, price: 180, lineTotal: 360, menuItemId: 'm1',
          refs: [{ orderId: 'order-1', itemId: 'i1' }, { orderId: 'order-2', itemId: 'i2' }] },
        { name: 'Coffee', quantity: 1, price: 120, lineTotal: 120, menuItemId: 'm2',
          refs: [{ orderId: 'order-3', itemId: 'i3' }] },
      ],
    };
    render(<RunningOrderSheet table={multiOrderTable} restaurantId="r1" onAddItems={() => {}} onBill={() => {}} onClose={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: /cancel order/i }));
    const confirmBtn = await screen.findByRole('button', { name: /confirm cancel/i });
    fireEvent.click(confirmBtn);
    await waitFor(() => {
      const cancelUrls = axios.post.mock.calls.map(([u]) => u).filter((u) => u.includes('/cancel'));
      expect(cancelUrls).toContain('/restaurants/r1/orders/order-1/cancel');
      expect(cancelUrls).toContain('/restaurants/r1/orders/order-2/cancel');
      expect(cancelUrls).toContain('/restaurants/r1/orders/order-3/cancel');
      // exactly the three distinct rounds — no dupes, nothing missed
      expect(cancelUrls).toHaveLength(3);
    });
  });

  it('Cancel order on a settled order shows a password prompt before calling cancelOrder', async () => {
    render(<RunningOrderSheet table={settledTable} restaurantId="r1" onAddItems={() => {}} onBill={() => {}} onClose={() => {}} />);
    const cancelBtn = screen.getByRole('button', { name: /cancel order/i });
    fireEvent.click(cancelBtn);
    // Password field should appear for settled orders
    const pwdField = await screen.findByLabelText(/password/i);
    expect(pwdField).toBeInTheDocument();
    // Fill password and confirm
    fireEvent.change(pwdField, { target: { value: 'secret123' } });
    const confirmBtn = screen.getByRole('button', { name: /confirm cancel/i });
    fireEvent.click(confirmBtn);
    await waitFor(() =>
      expect(axios.post).toHaveBeenCalledWith(
        '/restaurants/r1/orders/order-def/cancel',
        expect.objectContaining({ password: 'secret123', reason: expect.any(String) })
      )
    );
  });

  it('a captain sees no Cancel order or Cancel item controls', () => {
    useAuthStore.setState({ user: { role: 'captain' } });
    const table = {
      ...unsettledTable,
      items: [{ name: 'Lemonade', quantity: 2, price: 70, lineTotal: 140, menuItemId: 'm1', itemId: 'i1' }],
    };
    render(<RunningOrderSheet table={table} restaurantId="r1" onAddItems={() => {}} onBill={() => {}} onClose={() => {}} />);
    expect(screen.queryByRole('button', { name: /cancel order/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /cancel item/i })).not.toBeInTheDocument();
    useAuthStore.setState({ user: null });
  });
});

describe('RunningOrderSheet — GST split excludes exempt lines', () => {
  const withGst = { settings: { gstRatePercent: 5 } };

  it('a mineral-water line stamped taxExempt is out of the taxable base and its price is not double-taxed', () => {
    const table = {
      ...unsettledTable,
      runningTotal: 125, // server: 100 Thali + 5 GST + 20 exempt water
      items: [
        { name: 'Thali', quantity: 1, price: 100, lineTotal: 100 },
        { name: 'Mineral Water', quantity: 1, price: 20, lineTotal: 20, taxExempt: true },
      ],
    };
    render(
      <RestaurantProvider restaurant={withGst}>
        <RunningOrderSheet table={table} restaurantId="r1" onAddItems={() => {}} onBill={() => {}} onClose={() => {}} />
      </RestaurantProvider>,
    );
    expect(screen.getByText('Subtotal')).toBeInTheDocument();
    // Taxable base is 100 (water excluded), so CGST/SGST at 2.5% each is ₹2.50.
    expect(screen.getAllByText('₹2.50').length).toBeGreaterThan(0);
    // No "Round off" line — the breakdown reconciles exactly with the ₹125 total.
    expect(screen.queryByText('Round off')).not.toBeInTheDocument();
    expect(screen.getAllByText(/₹125/).length).toBeGreaterThan(0);
  });
});

describe('RunningOrderSheet — merge into a running table', () => {
  const freeTables = [{ tableId: 'tf', tableNumber: 9 }];
  const occupiedTables = [{ tableId: 'to', tableNumber: 5, runningTotal: 640 }];

  it('shows both target sections and confirms a MERGE with merge:true', async () => {
    const onTransferred = vi.fn();
    render(
      <RunningOrderSheet
        table={unsettledTable} restaurantId="r1"
        onAddItems={() => {}} onBill={() => {}} onClose={() => {}}
        freeTables={freeTables} occupiedTables={occupiedTables} onTransferred={onTransferred}
      />
    );
    // Merge is its own button, separate from Transfer.
    expect(screen.getByRole('button', { name: /transfer to another table/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /merge tables/i }));
    expect(screen.getByText(/merge tables — one bill/i)).toBeInTheDocument();
    expect(screen.queryByText(/move to free table/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('option', { name: /T5/i }));
    expect(await screen.findByText(/one seating — one bill/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /confirm merge/i }));
    await waitFor(() => expect(onTransferred).toHaveBeenCalled());
    const call = axios.post.mock.calls.find((c) => c[0].includes('/transfer-session'));
    expect(call[1]).toEqual({ targetTableId: 'to', merge: true });
  });

  it('a plain transfer to a free table sends no merge flag', async () => {
    render(
      <RunningOrderSheet
        table={unsettledTable} restaurantId="r1"
        onAddItems={() => {}} onBill={() => {}} onClose={() => {}}
        freeTables={freeTables} occupiedTables={occupiedTables} onTransferred={() => {}}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /transfer to another table/i }));
    expect(screen.queryByText(/merge tables — one bill/i)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('option', { name: /T9/i }));
    fireEvent.click(screen.getByRole('button', { name: /confirm transfer/i }));
    await waitFor(() => {
      const call = axios.post.mock.calls.find((c) => c[0].includes('/transfer-session'));
      expect(call[1]).toEqual({ targetTableId: 'tf' });
    });
  });

  it('with only running tables: Merge button shows, Transfer does not', () => {
    render(
      <RunningOrderSheet
        table={unsettledTable} restaurantId="r1"
        onAddItems={() => {}} onBill={() => {}} onClose={() => {}}
        freeTables={[]} occupiedTables={occupiedTables} onTransferred={() => {}}
      />
    );
    expect(screen.queryByRole('button', { name: /transfer to another table/i })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /merge tables/i })).toBeInTheDocument();
  });
});

describe('Clear table', () => {
  const seatedTable = { tableId: 't9', tableNumber: 9, status: 'seated', runningTotal: 0, items: [] };
  const renderSheet = (table, props = {}) =>
    render(<RunningOrderSheet table={table} restaurantId="r1" onAddItems={() => {}} onBill={() => {}} onClose={() => {}} {...props} />);

  afterEach(() => vi.restoreAllMocks());

  it('shows a Clear table button when the table status is seated', () => {
    renderSheet(seatedTable);
    expect(screen.getByRole('button', { name: /clear table/i })).toBeInTheDocument();
  });

  it('does NOT show it for bill_due, bill_printed or a live order', () => {
    for (const status of ['bill_due', 'bill_printed', 'preparing', 'pending_bill']) {
      const { unmount } = renderSheet({ ...unsettledTable, status });
      expect(screen.queryByRole('button', { name: /clear table/i })).toBeNull();
      unmount();
    }
  });

  it('calls clearTableSession and then onClose on confirm', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const onClose = vi.fn();
    const onTransferred = vi.fn();
    renderSheet(seatedTable, { onClose, onTransferred });
    fireEvent.click(screen.getByRole('button', { name: /clear table/i }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(axios.post).toHaveBeenCalledWith('/restaurants/r1/tables/t9/close-session');
    expect(onTransferred).toHaveBeenCalled();
  });

  it('does not call it when the confirmation is dismissed', () => {
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    const onClose = vi.fn();
    renderSheet(seatedTable, { onClose });
    fireEvent.click(screen.getByRole('button', { name: /clear table/i }));
    expect(axios.post).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('shows the server error and stays open when the call fails', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    axios.post.mockRejectedValueOnce({ response: { data: { error: 'Table has an order' } } });
    const onClose = vi.fn();
    renderSheet(seatedTable, { onClose });
    fireEvent.click(screen.getByRole('button', { name: /clear table/i }));
    expect(await screen.findByText('Table has an order')).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });
});
