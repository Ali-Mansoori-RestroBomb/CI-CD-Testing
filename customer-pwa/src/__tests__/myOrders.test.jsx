import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { addOrder } from '../selfOrderWallet.js';
import MyOrders from '../components/menu/MyOrders.jsx';

vi.mock('../api.js', () => ({ getOrderStatus: vi.fn().mockResolvedValue({ status: 'preparing' }) }));

beforeEach(() => localStorage.clear());

describe('MyOrders', () => {
  it('renders token, paid state and total from the wallet', () => {
    addOrder('r1', { orderId: 'o1', orderNumber: 'ORD-9', tokenNumber: 42, items: [{ name: 'Tea', qty: 2 }], total: 40, paymentStatus: 'paid', orderStatus: 'received', placedAt: Date.now() });
    render(<MyOrders restaurantId="r1" onClose={() => {}} />);
    expect(screen.getByText('42')).toBeInTheDocument();
    expect(screen.getByText(/PAID/i)).toBeInTheDocument();
    expect(screen.getByText(/Tea/)).toBeInTheDocument();
  });
  it('shows an empty state when the wallet is empty', () => {
    render(<MyOrders restaurantId="r1" onClose={() => {}} />);
    expect(screen.getByText(/No orders yet/i)).toBeInTheDocument();
  });
});
