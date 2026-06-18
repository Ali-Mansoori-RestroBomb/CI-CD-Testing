// client/src/pages/owner/spotmap/__tests__/SpotGrid.test.jsx
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import SpotGrid from '../SpotGrid.jsx';

const tables = [
  { tableId: 't1', tableNumber: 1, status: 'free' },
  { tableId: 't2', tableNumber: 2, status: 'preparing', runningTotal: 420, orderNumber: 'ORD-2', customerName: 'Ravi' },
];

describe('SpotGrid', () => {
  it('shows the colour key and tiles', () => {
    render(<SpotGrid tables={tables} counterOrders={[]} onTapSpot={() => {}} onNewTakeaway={() => {}} onTapToken={() => {}} />);
    expect(screen.getByText(/KEY/i)).toBeInTheDocument();
    expect(screen.getByText('1')).toBeInTheDocument();
    expect(screen.getByText('Making')).toBeInTheDocument();
  });
  it('tapping a free tile calls onTapSpot', () => {
    const onTapSpot = vi.fn();
    render(<SpotGrid tables={tables} counterOrders={[]} onTapSpot={onTapSpot} onNewTakeaway={() => {}} onTapToken={() => {}} />);
    fireEvent.click(screen.getByText('1'));
    expect(onTapSpot).toHaveBeenCalledWith(tables[0]);
  });
  it('NEW takeaway button fires its handler', () => {
    const onNew = vi.fn();
    render(<SpotGrid tables={tables} counterOrders={[]} onTapSpot={() => {}} onNewTakeaway={onNew} onTapToken={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: /new/i }));
    expect(onNew).toHaveBeenCalled();
  });
});
