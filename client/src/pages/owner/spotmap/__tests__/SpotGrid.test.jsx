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
    render(<SpotGrid tables={tables} parkedCount={0} onTapSpot={() => {}} onAddSpot={() => {}} onOpenParked={() => {}} />);
    expect(screen.getByText(/KEY/i)).toBeInTheDocument();
    expect(screen.getByText('1')).toBeInTheDocument();
    expect(screen.getByText('Making')).toBeInTheDocument();
  });

  it('tapping a free tile calls onTapSpot', () => {
    const onTapSpot = vi.fn();
    render(<SpotGrid tables={tables} parkedCount={0} onTapSpot={onTapSpot} onAddSpot={() => {}} onOpenParked={() => {}} />);
    fireEvent.click(screen.getByText('1'));
    expect(onTapSpot).toHaveBeenCalledWith(tables[0]);
  });

  it('Add spot button fires its handler', () => {
    const onAddSpot = vi.fn();
    render(<SpotGrid tables={tables} parkedCount={0} onTapSpot={() => {}} onAddSpot={onAddSpot} onOpenParked={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: /add spot/i }));
    expect(onAddSpot).toHaveBeenCalled();
  });

  it('Parked button fires its handler', () => {
    const onOpenParked = vi.fn();
    render(<SpotGrid tables={tables} parkedCount={2} onTapSpot={() => {}} onAddSpot={() => {}} onOpenParked={onOpenParked} />);
    fireEvent.click(screen.getByRole('button', { name: /parked/i }));
    expect(onOpenParked).toHaveBeenCalled();
  });

  it('marks AC and Non-AC spots', () => {
    const mixed = [
      { tableId: 'a1', tableNumber: 11, status: 'free', isAc: true },
      { tableId: 'a2', tableNumber: 12, status: 'free', isAc: false },
    ];
    render(<SpotGrid tables={mixed} parkedCount={0} onTapSpot={() => {}} onAddSpot={() => {}} onOpenParked={() => {}} />);
    expect(screen.getByText('AC')).toBeInTheDocument();
    expect(screen.getByText('NON-AC')).toBeInTheDocument();
  });

  it('a free spot shows a delete control that calls onDeleteSpot', () => {
    const onDeleteSpot = vi.fn();
    render(<SpotGrid tables={tables} parkedCount={0} onTapSpot={() => {}} onAddSpot={() => {}} onOpenParked={() => {}} onDeleteSpot={onDeleteSpot} />);
    fireEvent.click(screen.getByRole('button', { name: /delete spot 1/i }));
    expect(onDeleteSpot).toHaveBeenCalledWith(tables[0]);
  });

  it('an occupied spot has no delete control', () => {
    const onDeleteSpot = vi.fn();
    render(<SpotGrid tables={tables} parkedCount={0} onTapSpot={() => {}} onAddSpot={() => {}} onOpenParked={() => {}} onDeleteSpot={onDeleteSpot} />);
    expect(screen.queryByRole('button', { name: /delete spot 2/i })).toBeNull();
  });

  it('does NOT render TAKEAWAY/TOKENS lane', () => {
    render(<SpotGrid tables={tables} parkedCount={0} onTapSpot={() => {}} onAddSpot={() => {}} onOpenParked={() => {}} />);
    expect(screen.queryByText(/TAKEAWAY/i)).toBeNull();
    expect(screen.queryByText(/TOKENS/i)).toBeNull();
  });

  it('does NOT render a Spot/Counter toggle', () => {
    render(<SpotGrid tables={tables} parkedCount={0} onTapSpot={() => {}} onAddSpot={() => {}} onOpenParked={() => {}} />);
    expect(screen.queryByRole('button', { name: /counter/i })).toBeNull();
  });
});
