import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import RunningOrderSheet from '../RunningOrderSheet.jsx';

const table = { tableId: 't2', tableNumber: 2, status: 'preparing', runningTotal: 420, customerName: 'Ravi' };

describe('RunningOrderSheet', () => {
  it('shows running total and Add items, fires onAddItems', () => {
    const onAddItems = vi.fn();
    render(<RunningOrderSheet table={table} onAddItems={onAddItems} onBill={() => {}} onClose={() => {}} />);
    expect(screen.getByText(/₹420/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /add items/i }));
    expect(onAddItems).toHaveBeenCalled();
  });
});
