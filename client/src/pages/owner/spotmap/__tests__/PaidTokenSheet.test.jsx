import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import PaidTokenSheet from '../PaidTokenSheet.jsx';

const patch = vi.fn(() => Promise.resolve({ data: {} }));
vi.mock('../../../../api/axiosInstance.js', () => ({
  default: { patch: (...a) => patch(...a) },
}));

const dispatchPrint = vi.fn(() => Promise.resolve({ dispatchedVia: 'agent' }));
vi.mock('../../../../services/printDispatcher.js', () => ({
  dispatchPrint: (...a) => dispatchPrint(...a),
}));

const order = {
  _id: 'o9',
  tokenNumber: 8,
  total: 80,
  status: 'ready',
  payment: { status: 'paid' },
  items: [
    { _id: 'i1', name: 'Samosa', quantity: 2, price: 40 },
    { _id: 'i2', name: 'Voided thing', quantity: 1, price: 10, billAdjustment: { voided: true } },
  ],
};

const props = (over = {}) => ({
  restaurantId: 'r1',
  order,
  restaurant: { _id: 'r1', settings: { printerType: 'agent' } },
  onClose: vi.fn(),
  onRefresh: vi.fn(),
  ...over,
});

beforeEach(() => { patch.mockClear(); dispatchPrint.mockClear(); });

describe('PaidTokenSheet', () => {
  it('shows the token, the paid total and the items', () => {
    render(<PaidTokenSheet {...props()} />);
    expect(screen.getByText('#8')).toBeTruthy();
    expect(screen.getByText(/Paid · ₹80/)).toBeTruthy();
    expect(screen.getByText('Samosa')).toBeTruthy();
  });

  it('hides voided lines', () => {
    render(<PaidTokenSheet {...props()} />);
    expect(screen.queryByText('Voided thing')).toBeNull();
  });

  it('offers NO settle action — the money is already taken', () => {
    render(<PaidTokenSheet {...props()} />);
    expect(screen.queryByRole('button', { name: /bill & pay|settle|pay now/i })).toBeNull();
  });

  it('mark collected sets the order to served, then refreshes and closes', async () => {
    const p = props();
    render(<PaidTokenSheet {...p} />);

    fireEvent.click(screen.getByRole('button', { name: /mark collected/i }));

    await waitFor(() => expect(patch).toHaveBeenCalledWith(
      '/restaurants/r1/orders/o9/status',
      { status: 'served' },
    ));
    await waitFor(() => expect(p.onRefresh).toHaveBeenCalled());
    await waitFor(() => expect(p.onClose).toHaveBeenCalled());
  });

  it('surfaces a failure instead of closing', async () => {
    patch.mockRejectedValueOnce({ response: { data: { error: 'Nope' } } });
    const p = props();
    render(<PaidTokenSheet {...p} />);

    fireEvent.click(screen.getByRole('button', { name: /mark collected/i }));

    await waitFor(() => expect(screen.getByText('Nope')).toBeTruthy());
    expect(p.onClose).not.toHaveBeenCalled();
  });

  it('reprints the bill through the shared dispatcher', async () => {
    render(<PaidTokenSheet {...props()} />);

    fireEvent.click(screen.getByRole('button', { name: /reprint bill/i }));

    await waitFor(() => expect(dispatchPrint).toHaveBeenCalledWith(
      expect.objectContaining({ order, type: 'bill' }),
    ));
  });
});
