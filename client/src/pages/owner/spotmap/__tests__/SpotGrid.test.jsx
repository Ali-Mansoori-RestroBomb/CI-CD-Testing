// client/src/pages/owner/spotmap/__tests__/SpotGrid.test.jsx
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi, beforeAll } from 'vitest';
import SpotGrid, { zoneSections, tileLabel } from '../SpotGrid.jsx';

// scrollIntoView is not implemented in jsdom — mock it so highlight tests work.
beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
});

const tables = [
  { tableId: 't1', tableNumber: 1, status: 'free' },
  { tableId: 't2', tableNumber: 2, status: 'preparing', runningTotal: 420, orderNumber: 'ORD-2', customerName: 'Ravi' },
];

const assert_ = (actual, expected) => expect(actual).toBe(expected);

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

  // Jalaram Kathiyawadi runs three halls plus a takeaway row, so "AC / Non-AC"
  // collapses two distinct halls into one 40-tile block. Behind
  // flags.spotMapAreaSections the grid groups by Table.floorOrWing instead.
  describe('area sections (flags.spotMapAreaSections)', () => {
    const jalaram = [
      { tableId: 'n1', tableNumber: 1, status: 'free', isAc: false, floorOrWing: 'Non-AC' },
      { tableId: 'a1', tableNumber: 21, status: 'free', isAc: true, floorOrWing: 'AC-1' },
      { tableId: 'a2', tableNumber: 41, status: 'free', isAc: true, floorOrWing: 'AC-2' },
      { tableId: 'tk', tableNumber: 61, status: 'free', isAc: false, floorOrWing: 'Takeaway' },
    ];

    // The real Jalaram floor, exactly as it now sits in production: 70 spots
    // across four halls. This is the case the smaller fixtures above stand in
    // for — built at full size because the bug being fixed only showed up once
    // AC-1 and AC-2 were both populated and merged into one 40-tile block.
    const productionFloor = [
      ...Array.from({ length: 20 }, (_, i) => ({ tableId: `n${i}`, tableNumber: i + 1, status: 'free', isAc: false, floorOrWing: 'Non-AC' })),
      ...Array.from({ length: 20 }, (_, i) => ({ tableId: `a${i}`, tableNumber: i + 21, status: 'free', isAc: true, floorOrWing: 'AC-1' })),
      ...Array.from({ length: 20 }, (_, i) => ({ tableId: `b${i}`, tableNumber: i + 41, status: 'free', isAc: true, floorOrWing: 'AC-2' })),
      ...Array.from({ length: 10 }, (_, i) => ({ tableId: `t${i}`, tableNumber: i + 61, status: 'free', isAc: false, floorOrWing: 'Takeaway', label: `T${i + 1}` })),
    ];

    it('splits the real 70-spot floor into four halls of 20/20/20/10', () => {
      const s = zoneSections(productionFloor, { areaSections: true });
      expect(s.map((x) => [x.label, x.tiles.length])).toEqual([
        ['Non-AC', 20], ['AC-1', 20], ['AC-2', 20], ['Takeaway', 10],
      ]);
    });

    it('the floor opens at spot 1, not at the AC hall', () => {
      const s = zoneSections(productionFloor, { areaSections: true });
      expect(s[0].label).toBe('Non-AC');
      expect(s[0].tiles[0].tableNumber).toBe(1);
    });

    it('each hall holds exactly its own numbers — no spot lands in the wrong one', () => {
      const s = zoneSections(productionFloor, { areaSections: true });
      const range = (label) => {
        const nums = s.find((x) => x.label === label).tiles.map((t) => t.tableNumber);
        return [Math.min(...nums), Math.max(...nums)];
      };
      expect(range('Non-AC')).toEqual([1, 20]);
      expect(range('AC-1')).toEqual([21, 40]);
      expect(range('AC-2')).toEqual([41, 60]);
      expect(range('Takeaway')).toEqual([61, 70]);
    });

    it('renders four headings in floor order, with no merged "AC" block', () => {
      render(<SpotGrid tables={productionFloor} parkedCount={0} onTapSpot={() => {}} onAddSpot={() => {}} onOpenParked={() => {}} areaSections />);
      const headings = screen.getAllByRole('heading').map((h) => h.textContent.trim());
      expect(headings).toEqual(['Non-AC', 'AC-1', 'AC-2', 'Takeaway']);
      // The bug in the screenshot: spots 21-60 under a single "AC" heading.
      expect(screen.queryByRole('heading', { name: /^AC$/ })).toBeNull();
    });

    it('spot 41 sits under AC-2, not under AC-1', () => {
      render(<SpotGrid tables={productionFloor} parkedCount={0} onTapSpot={() => {}} onAddSpot={() => {}} onOpenParked={() => {}} areaSections />);
      const ac2 = screen.getByRole('heading', { name: /^AC-2$/ });
      const takeaway = screen.getByRole('heading', { name: /^Takeaway$/ });
      const tile41 = screen.getAllByText('41')[0];
      // 41 falls after the AC-2 heading and before the Takeaway one.
      expect(ac2.compareDocumentPosition(tile41) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(takeaway.compareDocumentPosition(tile41) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
    });

    it('all 70 spots survive the regrouping', () => {
      const s = zoneSections(productionFloor, { areaSections: true });
      expect(s.flatMap((x) => x.tiles)).toHaveLength(70);
      expect(new Set(s.flatMap((x) => x.tiles.map((t) => t.tableNumber))).size).toBe(70);
    });

    it('orders sections by their lowest spot number, matching the floor numbering', () => {
      const s = zoneSections(jalaram, { areaSections: true });
      expect(s.map((x) => x.label)).toEqual(['Non-AC', 'AC-1', 'AC-2', 'Takeaway']);
    });

    it('keeps AC-1 and AC-2 as separate headings rather than one merged AC block', () => {
      render(<SpotGrid tables={jalaram} parkedCount={0} onTapSpot={() => {}} onAddSpot={() => {}} onOpenParked={() => {}} areaSections />);
      expect(screen.getByRole('heading', { name: /^AC-1$/ })).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: /^AC-2$/ })).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: /^Takeaway$/ })).toBeInTheDocument();
      // ...and no bare "AC" heading swallowing them both.
      expect(screen.queryByRole('heading', { name: /^AC$/ })).toBeNull();
    });

    it('an AC hall keeps its AC styling, whatever it is called', () => {
      const s = zoneSections(jalaram, { areaSections: true });
      expect(s.find((x) => x.label === 'AC-1').isAc).toBe(true);
      expect(s.find((x) => x.label === 'Takeaway').isAc).toBe(false);
    });

    it('every tile still renders — none is dropped by the regrouping', () => {
      render(<SpotGrid tables={jalaram} parkedCount={0} onTapSpot={() => {}} onAddSpot={() => {}} onOpenParked={() => {}} areaSections />);
      // getAllByText, not getByText: every tile is rendered twice — once in the
      // `hidden md:grid` desktop grid and once as the mobile tile — so a single
      // spot legitimately matches more than one node.
      for (const n of ['1', '21', '41', '61']) expect(screen.getAllByText(n).length).toBeGreaterThan(0);
    });

    it('a spot with no area falls back to its AC/Non-AC bucket instead of vanishing', () => {
      const s = zoneSections(
        [...jalaram, { tableId: 'x', tableNumber: 99, status: 'free', isAc: true }],
        { areaSections: true },
      );
      expect(s.flatMap((x) => x.tiles)).toHaveLength(5);
      expect(s.find((x) => x.label === 'AC').tiles.map((t) => t.tableNumber)).toEqual([99]);
    });

    it('an unnamed non-AC spot merges into a hall actually named "Non-AC"', () => {
      const s = zoneSections(
        [...jalaram, { tableId: 'x', tableNumber: 2, status: 'free', isAc: false }],
        { areaSections: true },
      );
      expect(s.map((x) => x.label)).toEqual(['Non-AC', 'AC-1', 'AC-2', 'Takeaway']);
      expect(s[0].tiles.map((t) => t.tableNumber)).toEqual([1, 2]);
    });

    it('one named area alone renders flat, with no divider', () => {
      const single = [
        { tableId: 'r1', tableNumber: 1, status: 'free', isAc: false, floorOrWing: 'Non-AC' },
        { tableId: 'r2', tableNumber: 2, status: 'free', isAc: false, floorOrWing: 'Non-AC' },
      ];
      render(<SpotGrid tables={single} parkedCount={0} onTapSpot={() => {}} onAddSpot={() => {}} onOpenParked={() => {}} areaSections />);
      expect(screen.queryByRole('heading', { name: /non-ac/i })).toBeNull();
    });

    // The flag is the whole point: four outlets already name their areas for
    // printer routing and must keep the floor plan they have today.
    it('IGNORES named areas when the flag is off — AC first, exactly as before', () => {
      const s = zoneSections(jalaram, { areaSections: false });
      expect(s.map((x) => x.label)).toEqual(['AC', 'Non-AC']);
      expect(s[0].tiles.map((t) => t.tableNumber)).toEqual([21, 41]);
      expect(s[1].tiles.map((t) => t.tableNumber)).toEqual([1, 61]);
    });

    it('defaults to off when the prop is not passed at all', () => {
      render(<SpotGrid tables={jalaram} parkedCount={0} onTapSpot={() => {}} onAddSpot={() => {}} onOpenParked={() => {}} />);
      expect(screen.getByRole('heading', { name: /^AC$/ })).toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: /^AC-1$/ })).toBeNull();
    });

    // Sip & Kush numbers a Non-AC counter 0, so number-ordering the legacy path
    // would have knocked its AC hall off the top of the page.
    it('does not reorder a legacy AC/Non-AC map that numbers a Non-AC spot lowest', () => {
      const sipKush = [
        { tableId: 'z', tableNumber: 0, status: 'free', isAc: false },
        { tableId: 'a', tableNumber: 3, status: 'free', isAc: true },
      ];
      expect(zoneSections(sipKush, { areaSections: false }).map((x) => x.label)).toEqual(['AC', 'Non-AC']);
    });
  });

  // Jalaram's takeaway row is spots 61-70 but the floor calls them P1-P10. The
  // tile printed 61 while the ticket said P1 — a good way to send an order to the
  // wrong hand.
  describe('short spot labels on the tile (flags.spotMapShortLabels)', () => {
    const takeaway = { tableId: 'p1', tableNumber: 61, status: 'free', isAc: false, label: 'P1' };
    const plain = { tableId: 't1', tableNumber: 5, status: 'free', isAc: false, label: 'Table 5' };
    const counter = { tableId: 'c0', tableNumber: 0, status: 'free', isAc: false, label: 'Counter Pickup' };

    it('shows the short label in place of the number', () => {
      assert_(tileLabel(takeaway, true), 'P1');
    });

    it('shows the NUMBER when the flag is off — 30 outlets already have labels', () => {
      assert_(tileLabel(takeaway, false), 61);
    });

    it('a long label never reaches the tile, even with the flag on', () => {
      // One line of 22px type. "Counter Pickup" would blow the tile apart.
      assert_(tileLabel(counter, true), 0);
      assert_(tileLabel(plain, true), 5);
    });

    it('falls back to the number when there is no label at all', () => {
      assert_(tileLabel({ tableNumber: 9 }, true), 9);
      assert_(tileLabel({ tableNumber: 9, label: '   ' }, true), 9);
    });

    it('a label that just repeats the number is not worth showing', () => {
      assert_(tileLabel({ tableNumber: 7, label: '7' }, true), 7);
    });

    it('renders the label on the real tile, not just in the helper', () => {
      render(<SpotGrid tables={[takeaway]} parkedCount={0} onTapSpot={() => {}} onAddSpot={() => {}} onOpenParked={() => {}} shortLabels />);
      expect(screen.getAllByText('P1').length).toBeGreaterThan(0);
      expect(screen.queryByText('61')).toBeNull();
    });

    it('renders the number when the flag is off', () => {
      render(<SpotGrid tables={[takeaway]} parkedCount={0} onTapSpot={() => {}} onAddSpot={() => {}} onOpenParked={() => {}} />);
      expect(screen.getAllByText('61').length).toBeGreaterThan(0);
      expect(screen.queryByText('P1')).toBeNull();
    });
  });

  // The tablets at Jalaram render the mobile 4-column grid (their CSS width
  // falls under Tailwind's `md` breakpoint) with tiles too cramped to read at
  // a glance. flags.spotMapLargeTiles drops the column count so each tile gets
  // more room, on both the mobile grid and the md+/landscape one.
  describe('large tiles (flags.spotMapLargeTiles)', () => {
    const four = [
      { tableId: 't1', tableNumber: 1, status: 'free' },
      { tableId: 't2', tableNumber: 2, status: 'free' },
      { tableId: 't3', tableNumber: 3, status: 'free' },
      { tableId: 't4', tableNumber: 4, status: 'free' },
    ];

    it('mobile grid: 3 columns instead of 4 when the flag is on', () => {
      const { container } = render(<SpotGrid tables={four} parkedCount={0} onTapSpot={() => {}} onAddSpot={() => {}} onOpenParked={() => {}} largeTiles />);
      const mobileGrid = container.querySelector('.grid.gap-2.md\\:hidden');
      expect(mobileGrid.className).toContain('grid-cols-3');
      expect(mobileGrid.className).not.toContain('grid-cols-4');
    });

    it('mobile grid: unchanged at 4 columns when the flag is off', () => {
      const { container } = render(<SpotGrid tables={four} parkedCount={0} onTapSpot={() => {}} onAddSpot={() => {}} onOpenParked={() => {}} />);
      const mobileGrid = container.querySelector('.grid.gap-2.md\\:hidden');
      expect(mobileGrid.className).toContain('grid-cols-4');
    });

    it('desktop/landscape grid: 5 columns instead of 6 when the flag is on', () => {
      const { container } = render(<SpotGrid tables={four} parkedCount={0} onTapSpot={() => {}} onAddSpot={() => {}} onOpenParked={() => {}} largeTiles />);
      const desktopGrid = container.querySelector('.hidden.md\\:grid');
      expect(desktopGrid.className).toContain('grid-cols-5');
      expect(desktopGrid.className).not.toContain('grid-cols-6');
    });

    it('desktop/landscape grid: unchanged at 6 columns when the flag is off', () => {
      const { container } = render(<SpotGrid tables={four} parkedCount={0} onTapSpot={() => {}} onAddSpot={() => {}} onOpenParked={() => {}} />);
      const desktopGrid = container.querySelector('.hidden.md\\:grid');
      expect(desktopGrid.className).toContain('grid-cols-6');
    });

    it('every tile still renders, and taps still fire, with the flag on', () => {
      const onTapSpot = vi.fn();
      render(<SpotGrid tables={four} parkedCount={0} onTapSpot={onTapSpot} onAddSpot={() => {}} onOpenParked={() => {}} largeTiles />);
      for (const n of ['1', '2', '3', '4']) expect(screen.getAllByText(n).length).toBeGreaterThan(0);
      fireEvent.click(screen.getAllByText('2')[0]);
      expect(onTapSpot).toHaveBeenCalledWith(four[1]);
    });

    it('defaults to off when the prop is not passed at all', () => {
      const { container } = render(<SpotGrid tables={four} parkedCount={0} onTapSpot={() => {}} onAddSpot={() => {}} onOpenParked={() => {}} />);
      expect(container.querySelector('.grid.gap-2.md\\:hidden').className).toContain('grid-cols-4');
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

  describe('highlight ring', () => {
    it('applies ring classes to the tile matching highlightTableNumber', () => {
      render(
        <SpotGrid
          tables={tables}
          parkedCount={0}
          onTapSpot={() => {}}
          onAddSpot={() => {}}
          onOpenParked={() => {}}
          highlightTableNumber={1}
        />,
      );
      // Tile 1 (tableNumber=1) should have the ring classes
      const tile1Button = screen.getByText('1').closest('button');
      expect(tile1Button.className).toContain('ring-2');
      expect(tile1Button.className).toContain('ring-blue-500');
      expect(tile1Button.className).toContain('ring-offset-2');
    });

    it('does NOT apply ring classes to non-matching tiles', () => {
      render(
        <SpotGrid
          tables={tables}
          parkedCount={0}
          onTapSpot={() => {}}
          onAddSpot={() => {}}
          onOpenParked={() => {}}
          highlightTableNumber={1}
        />,
      );
      // Tile 2 (tableNumber=2) should NOT have the ring
      const tile2Button = screen.getByText('2').closest('button');
      expect(tile2Button.className).not.toContain('ring-2');
    });

    it('applies no ring classes when highlightTableNumber is null', () => {
      render(
        <SpotGrid
          tables={tables}
          parkedCount={0}
          onTapSpot={() => {}}
          onAddSpot={() => {}}
          onOpenParked={() => {}}
          highlightTableNumber={null}
        />,
      );
      const tile1Button = screen.getByText('1').closest('button');
      expect(tile1Button.className).not.toContain('ring-2');
    });

    it('calls scrollIntoView on the highlighted tile', () => {
      const scrollSpy = vi.spyOn(Element.prototype, 'scrollIntoView');
      render(
        <SpotGrid
          tables={tables}
          parkedCount={0}
          onTapSpot={() => {}}
          onAddSpot={() => {}}
          onOpenParked={() => {}}
          highlightTableNumber={1}
        />,
      );
      expect(scrollSpy).toHaveBeenCalledWith({ behavior: 'smooth', block: 'center' });
    });

    it('works with string highlightTableNumber matching a numeric tableNumber', () => {
      render(
        <SpotGrid
          tables={tables}
          parkedCount={0}
          onTapSpot={() => {}}
          onAddSpot={() => {}}
          onOpenParked={() => {}}
          highlightTableNumber="2"
        />,
      );
      const tile2Button = screen.getByText('2').closest('button');
      expect(tile2Button.className).toContain('ring-2');
    });
  });
});
