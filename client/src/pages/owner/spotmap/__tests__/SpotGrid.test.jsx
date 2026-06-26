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

  it('marks AC and Non-AC badges on tiles', () => {
    const mixed = [
      { tableId: 'a1', tableNumber: 11, status: 'free', isAc: true },
      { tableId: 'a2', tableNumber: 12, status: 'free', isAc: false },
    ];
    render(<SpotGrid tables={mixed} parkedCount={0} onTapSpot={() => {}} onAddSpot={() => {}} onOpenParked={() => {}} />);
    // With both groups present, "AC" appears as both section header and tile badge
    expect(screen.getAllByText('AC').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('NON-AC').length).toBeGreaterThanOrEqual(1);
  });

  describe('AC / Non-AC section bifurcation', () => {
    const acTables = [
      { tableId: 'ac1', tableNumber: 1, status: 'free', isAc: true },
      { tableId: 'ac2', tableNumber: 2, status: 'preparing', runningTotal: 200, isAc: true },
    ];
    const nonAcTables = [
      { tableId: 'na1', tableNumber: 3, status: 'free', isAc: false },
      { tableId: 'na2', tableNumber: 4, status: 'free', isAc: false },
    ];
    const mixed = [...acTables, ...nonAcTables];

    it('renders an "AC" section header and a "Non-AC" section header when both groups are non-empty', () => {
      render(<SpotGrid tables={mixed} parkedCount={0} onTapSpot={() => {}} onAddSpot={() => {}} onOpenParked={() => {}} />);
      expect(screen.getByRole('heading', { name: /^AC$/i })).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: /non-ac/i })).toBeInTheDocument();
    });

    it('renders AC tiles under the AC section header', () => {
      render(<SpotGrid tables={mixed} parkedCount={0} onTapSpot={() => {}} onAddSpot={() => {}} onOpenParked={() => {}} />);
      const acHeading = screen.getByRole('heading', { name: /^AC$/i });
      const nonAcHeading = screen.getByRole('heading', { name: /non-ac/i });
      // tile "1" should appear before the Non-AC heading in the DOM
      const tile1 = screen.getByText('1');
      // tile "3" should appear after the AC heading
      const tile3 = screen.getByText('3');
      expect(acHeading.compareDocumentPosition(tile1) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(nonAcHeading.compareDocumentPosition(tile3) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('does NOT render section headers when all tables are Non-AC', () => {
      render(<SpotGrid tables={nonAcTables} parkedCount={0} onTapSpot={() => {}} onAddSpot={() => {}} onOpenParked={() => {}} />);
      expect(screen.queryByRole('heading', { name: /^AC$/i })).toBeNull();
      expect(screen.queryByRole('heading', { name: /non-ac/i })).toBeNull();
    });

    it('does NOT render section headers when all tables are AC', () => {
      render(<SpotGrid tables={acTables} parkedCount={0} onTapSpot={() => {}} onAddSpot={() => {}} onOpenParked={() => {}} />);
      expect(screen.queryByRole('heading', { name: /^AC$/i })).toBeNull();
      expect(screen.queryByRole('heading', { name: /non-ac/i })).toBeNull();
    });

    it('does NOT render section headers when tables have no isAc field (legacy)', () => {
      render(<SpotGrid tables={tables} parkedCount={0} onTapSpot={() => {}} onAddSpot={() => {}} onOpenParked={() => {}} />);
      expect(screen.queryByRole('heading', { name: /^AC$/i })).toBeNull();
      expect(screen.queryByRole('heading', { name: /non-ac/i })).toBeNull();
    });

    it('still shows all tiles when both groups are present', () => {
      render(<SpotGrid tables={mixed} parkedCount={0} onTapSpot={() => {}} onAddSpot={() => {}} onOpenParked={() => {}} />);
      expect(screen.getByText('1')).toBeInTheDocument();
      expect(screen.getByText('2')).toBeInTheDocument();
      expect(screen.getByText('3')).toBeInTheDocument();
      expect(screen.getByText('4')).toBeInTheDocument();
    });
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
