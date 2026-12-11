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

describe('MethodRow — the item list must not hide sales silently', () => {
  const many = (n) => Array.from({ length: n }, (_, i) => ({ name: `Item ${i + 1}`, qty: n - i, revenue: (n - i) * 10 }));

  it('shows every item once expanded, not just the busiest eight', async () => {
    // A real shift had 23 distinct cash items; the old cap showed 8 and said nothing,
    // so a ₹600 ice cream sale simply was not on the list.
    render(<MethodRow label="Cash sales" method={{ count: 49, amount: 1000, discount: 0, items: many(23) }} />);
    fireEvent.click(screen.getByRole('button', { name: /cash sales/i }));

    expect(screen.getByText('Item 1')).toBeInTheDocument();
    expect(screen.queryByText('Item 23')).not.toBeInTheDocument();

    // …and it SAYS how many it is holding back.
    const more = screen.getByRole('button', { name: /show all 23 items \(15 more\)/i });
    fireEvent.click(more);
    expect(screen.getByText('Item 23')).toBeInTheDocument();
  });

  it('offers no expander when everything already fits', async () => {
    render(<MethodRow label="UPI" method={{ count: 3, amount: 100, discount: 0, items: many(5) }} />);
    fireEvent.click(screen.getByRole('button', { name: /upi/i }));
    expect(screen.getByText('Item 5')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /show all/i })).not.toBeInTheDocument();
  });
});
