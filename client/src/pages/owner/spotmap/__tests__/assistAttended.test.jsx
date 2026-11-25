// client/src/pages/owner/spotmap/__tests__/assistAttended.test.jsx
// #308 — the running sheet is where a waiter clears the call they just answered.
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const clearAssistance = vi.fn();
vi.mock('../../../../api/spotmap.js', () => ({
  clearAssistance: (...a) => clearAssistance(...a),
  transferTableSession: vi.fn(),
  previewTableTransfer: vi.fn(),
  getPendingWaitlistGuest: vi.fn().mockResolvedValue(null),
}));
vi.mock('../../../../context/RestaurantContext.jsx', () => ({
  useRestaurant: () => ({ settings: {} }),
}));
vi.mock('../../../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ user: { role: 'owner' } }),
}));

import RunningOrderSheet from '../RunningOrderSheet.jsx';

const base = {
  tableId: 't1',
  tableNumber: 7,
  status: 'received',
  runningTotal: 450,
  items: [{ itemId: 'a', name: 'Latte', quantity: 1, price: 450, lineTotal: 450 }],
};

function renderSheet(table, extra = {}) {
  return render(
    <RunningOrderSheet
      table={table}
      restaurantId="r1"
      onAddItems={() => {}}
      onBill={() => {}}
      onClose={() => {}}
      onItemsChanged={() => {}}
      {...extra}
    />
  );
}

beforeEach(() => { clearAssistance.mockReset(); clearAssistance.mockResolvedValue({ ok: true, cleared: 1 }); });

describe('#308 attending a call from the running sheet', () => {
  it('shows nothing when no call is open', () => {
    renderSheet(base);
    expect(screen.queryByRole('button', { name: /attended/i })).toBeNull();
  });

  it('shows the call and who it is from', () => {
    renderSheet({ ...base, assistanceRequested: true, assistanceType: 'waiter' });
    expect(screen.getByText(/waiter called/i)).toBeTruthy();
    expect(screen.getByRole('button', { name: /attended/i })).toBeTruthy();
  });

  it('labels an assistance call differently from a waiter call', () => {
    renderSheet({ ...base, assistanceRequested: true, assistanceType: 'assistance' });
    expect(screen.getByText(/assistance requested/i)).toBeTruthy();
  });

  it('Attended clears the call for this table and refreshes the board', async () => {
    const onItemsChanged = vi.fn();
    renderSheet({ ...base, assistanceRequested: true, assistanceType: 'waiter' }, { onItemsChanged });
    fireEvent.click(screen.getByRole('button', { name: /attended/i }));
    await waitFor(() => expect(clearAssistance).toHaveBeenCalledWith('r1', 't1'));
    await waitFor(() => expect(onItemsChanged).toHaveBeenCalled());
  });

  it('a failed clear says so and leaves the call up', async () => {
    clearAssistance.mockRejectedValue({ response: { data: { error: 'Table not found' } } });
    renderSheet({ ...base, assistanceRequested: true, assistanceType: 'waiter' });
    fireEvent.click(screen.getByRole('button', { name: /attended/i }));
    await waitFor(() => expect(screen.getByText('Table not found')).toBeTruthy());
    expect(screen.getByRole('button', { name: /attended/i })).toBeTruthy();
  });
});
