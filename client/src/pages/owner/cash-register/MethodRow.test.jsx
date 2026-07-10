import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import MethodRow from './MethodRow.jsx';

describe('MethodRow', () => {
  const method = {
    count: 3,
    amount: 12347,
    discount: 200,
    items: [
      { name: 'Pizza', qty: 18, revenue: 5400 },
      { name: 'Momos', qty: 9, revenue: 1260 },
    ],
  };

  it('shows the order count badge and amount', () => {
    render(<MethodRow label="UPI" method={method} />);
    expect(screen.getByText('UPI')).toBeInTheDocument();
    expect(screen.getByText('3 ord')).toBeInTheDocument();
    expect(screen.getByText('₹12,347')).toBeInTheDocument();
  });

  it('shows the per-method discount when showDiscount', () => {
    render(<MethodRow label="UPI" method={method} />);
    expect(screen.getByText('discount given')).toBeInTheDocument();
    expect(screen.getByText('−₹200')).toBeInTheDocument();
  });

  it('hides the discount line when showDiscount is false', () => {
    render(<MethodRow label="Cash sales" method={method} showDiscount={false} />);
    expect(screen.queryByText('discount given')).not.toBeInTheDocument();
  });

  it('expands to the item breakdown on click', () => {
    render(<MethodRow label="UPI" method={method} />);
    expect(screen.queryByText('Pizza')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button'));
    expect(screen.getByText('Pizza')).toBeInTheDocument();
    expect(screen.getByText('×18')).toBeInTheDocument();
    expect(screen.getByText('Momos')).toBeInTheDocument();
  });

  it('is not expandable when there are no items', () => {
    render(<MethodRow label="Card" method={{ count: 0, amount: 0, discount: 0, items: [] }} />);
    expect(screen.getByRole('button')).toBeDisabled();
    expect(screen.getByText('0 ord')).toBeInTheDocument();
  });
});
