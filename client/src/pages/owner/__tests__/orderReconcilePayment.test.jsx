// Payment-method change inside the Edit order (reconcile) panel:
// settled single-tender orders show Cash/UPI/Card/Online chips; picking a
// different one sends `paymentMethod` in the reconcile body. Hidden for
// unsettled, split-tender, and gateway-paid orders.

import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../api/axiosInstance.js', () => ({
  default: { get: vi.fn(() => Promise.resolve({ data: [] })) },
}));

const reconcileOrderMock = vi.fn(() => Promise.resolve({ order: {}, delta: 0 }));
vi.mock('../../../api/orders.js', () => ({
  reconcileOrder: (...args) => reconcileOrderMock(...args),
}));

import OrderReconcilePanel from '../OrderReconcilePanel.jsx';

const baseOrder = (extra = {}) => ({
  _id: 'ord1',
  orderNumber: 'ORD-0001',
  items: [{ _id: 'item_a', menuItemId: 'mi_a', name: 'Chai', price: 50, quantity: 2 }],
  subtotal: 100,
  total: 100,
  paymentMethod: 'cash',
  payment: { status: 'paid', amount: 100, method: 'cash' },
  ...extra,
});

beforeEach(() => reconcileOrderMock.mockClear());

describe('OrderReconcilePanel payment method', () => {
  it('shows the chips and sends paymentMethod when changed', async () => {
    render(<OrderReconcilePanel restaurantId="r1" order={baseOrder()} onCancel={() => {}} onSaved={() => {}} />);
    expect(screen.getByText('Payment method')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'UPI' }));
    fireEvent.click(screen.getByRole('button', { name: /save changes/i }));
    await waitFor(() => expect(reconcileOrderMock).toHaveBeenCalled());
    expect(reconcileOrderMock.mock.calls[0][2].paymentMethod).toBe('upi');
  });

  it('does not send paymentMethod when unchanged', async () => {
    render(<OrderReconcilePanel restaurantId="r1" order={baseOrder()} onCancel={() => {}} onSaved={() => {}} />);
    // Edit something else first — a save with nothing changed no longer sends anything at
    // all, because reconciling an untouched order still recomputes its total and can move
    // it by a rounding paisa.
    fireEvent.click(screen.getByRole('button', { name: /increase quantity/i }));
    fireEvent.click(screen.getByRole('button', { name: /save changes/i }));
    await waitFor(() => expect(reconcileOrderMock).toHaveBeenCalled());
    expect(reconcileOrderMock.mock.calls[0][2].paymentMethod).toBeUndefined();
  });

  it('a save that changed nothing does not hit the server at all', async () => {
    const onCancel = vi.fn();
    render(<OrderReconcilePanel restaurantId="r1" order={baseOrder()} onCancel={onCancel} onSaved={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: /save changes/i }));
    await waitFor(() => expect(onCancel).toHaveBeenCalled());
    expect(reconcileOrderMock).not.toHaveBeenCalled();
  });

  it('hidden for unsettled orders', () => {
    render(<OrderReconcilePanel restaurantId="r1" order={baseOrder({ paymentMethod: null, payment: { status: 'pending' } })} onCancel={() => {}} onSaved={() => {}} />);
    expect(screen.queryByText('Payment method')).not.toBeInTheDocument();
  });

  it('shown for a single-line split (how settle records one tender)', () => {
    const order = baseOrder({ paymentMethod: 'upi', payment: { status: 'paid', method: 'upi', split: [{ method: 'upi', amount: 100 }] } });
    render(<OrderReconcilePanel restaurantId="r1" order={order} onCancel={() => {}} onSaved={() => {}} />);
    expect(screen.getByText('Payment method')).toBeInTheDocument();
  });

  it('hidden for split-tender orders', () => {
    const order = baseOrder({ payment: { status: 'paid', method: 'cash', split: [{ method: 'cash', amount: 60 }, { method: 'upi', amount: 40 }] } });
    render(<OrderReconcilePanel restaurantId="r1" order={order} onCancel={() => {}} onSaved={() => {}} />);
    expect(screen.queryByText('Payment method')).not.toBeInTheDocument();
  });

  it('hidden for gateway-paid orders', () => {
    const order = baseOrder({ payment: { status: 'paid', method: 'razorpay', gatewayPaymentId: 'pay_x' } });
    render(<OrderReconcilePanel restaurantId="r1" order={order} onCancel={() => {}} onSaved={() => {}} />);
    expect(screen.queryByText('Payment method')).not.toBeInTheDocument();
  });
});
