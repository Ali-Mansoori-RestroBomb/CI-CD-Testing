import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import FlashHome from '../FlashHome.jsx';

const now = Date.now();
const iso = (minsAgo = 0) => new Date(now - minsAgo * 60_000).toISOString();

const orders = [
  {
    _id: 'a', tokenNumber: 7, total: 240, status: 'preparing', payment: {},
    createdAt: iso(12), customerName: 'Blue shirt', roundSeq: 2,
  },
  {
    _id: 'b', tokenNumber: 8, total: 80, status: 'ready', payment: { status: 'paid' },
    createdAt: iso(3),
  },
];

const props = (over = {}) => ({
  orders,
  now,
  onNew: vi.fn(),
  onOpenTab: vi.fn(),
  onOpenPaid: vi.fn(),
  ...over,
});

describe('FlashHome', () => {
  it('renders both lanes with counts', () => {
    render(<FlashHome {...props()} />);
    expect(screen.getByText(/OPEN TABS · 1/i)).toBeTruthy();
    expect(screen.getByText(/PAID · WAITING · 1/i)).toBeTruthy();
  });

  it('shows the token number, label and running total on an open tab', () => {
    render(<FlashHome {...props()} />);
    expect(screen.getByText('#7')).toBeTruthy();
    expect(screen.getByText('Blue shirt')).toBeTruthy();
    expect(screen.getByText('₹240')).toBeTruthy();
  });

  it('badges a tab that has taken more than one round', () => {
    render(<FlashHome {...props()} />);
    expect(screen.getByText('R2')).toBeTruthy();
  });

  it('falls back to Walk-in when a tab has no label', () => {
    render(<FlashHome {...props({ orders: [{ ...orders[0], customerName: undefined }] })} />);
    expect(screen.getByText('Walk-in')).toBeTruthy();
  });

  it('calls onOpenTab with the order when an open tab is tapped', () => {
    const p = props();
    render(<FlashHome {...p} />);
    fireEvent.click(screen.getByLabelText(/token 7/i));
    expect(p.onOpenTab).toHaveBeenCalledWith(orders[0]);
  });

  it('calls onOpenPaid with the order when a paid token is tapped', () => {
    const p = props();
    render(<FlashHome {...p} />);
    fireEvent.click(screen.getByLabelText(/token 8/i));
    expect(p.onOpenPaid).toHaveBeenCalledWith(orders[1]);
  });

  it('labels a paid token with its kitchen status as text, not colour alone', () => {
    render(<FlashHome {...props()} />);
    expect(screen.getByText('READY')).toBeTruthy();
  });

  it('shows the empty state and a New order CTA when nothing is live', () => {
    const p = props({ orders: [] });
    render(<FlashHome {...p} />);
    fireEvent.click(screen.getByRole('button', { name: /new order/i }));
    expect(p.onNew).toHaveBeenCalled();
  });

  it('keeps a New order CTA when tokens are live', () => {
    const p = props();
    render(<FlashHome {...p} />);
    fireEvent.click(screen.getByRole('button', { name: /new order/i }));
    expect(p.onNew).toHaveBeenCalled();
  });

  it('hides a lane header when that lane is empty', () => {
    render(<FlashHome {...props({ orders: [orders[0]] })} />);
    expect(screen.getByText(/OPEN TABS · 1/i)).toBeTruthy();
    expect(screen.queryByText(/PAID · WAITING/i)).toBeNull();
  });

  it('renders the delivery lane when one is supplied', () => {
    render(<FlashHome {...props({ deliveryTiles: <div>delivery tile</div>, deliveryCount: 1 })} />);
    expect(screen.getByText('delivery tile')).toBeTruthy();
  });
});
