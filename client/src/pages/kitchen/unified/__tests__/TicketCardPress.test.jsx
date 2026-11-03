import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import TicketCard from '../TicketCard.jsx';
import { createPressTracker } from '../pressTracker.js';

const card = {
  order: { _id: 'o1', orderNumber: 'ORD-0541', createdAt: new Date().toISOString(), orderType: 'counter' },
  rows: [{ index: 0, quantity: 1, name: 'Set Dose', tappable: true, done: false }],
  canFinish: true,
};
const base = { pending: undefined, error: null, undoable: false, onAllDone: () => {}, onUndo: () => {} };

describe('TicketCard presses', () => {
  it('re-render between press and release still marks the row', () => {
    const onTapRow = vi.fn();
    const tracker = createPressTracker();
    const { rerender } = render(<TicketCard {...base} card={card} tracker={tracker} onTapRow={onTapRow} />);
    fireEvent.pointerDown(screen.getByText('Set Dose').closest('button'), { clientX: 10, clientY: 10, pointerType: 'touch' });
    rerender(<TicketCard {...base} card={{ ...card, rows: card.rows.map((r) => ({ ...r })) }} tracker={tracker} onTapRow={onTapRow} />);
    const btn = screen.getByText('Set Dose').closest('button');
    fireEvent.pointerUp(btn, { clientX: 14, clientY: 12, pointerType: 'touch' });
    fireEvent.click(btn, { detail: 1 });
    expect(onTapRow).toHaveBeenCalledTimes(1);
    expect(onTapRow).toHaveBeenCalledWith(0);
  });

  it('a busy row ignores the press', () => {
    const onTapRow = vi.fn();
    render(<TicketCard {...base} pending={[0]} card={card} tracker={createPressTracker()} onTapRow={onTapRow} />);
    const btn = screen.getByText('Set Dose').closest('button');
    fireEvent.pointerDown(btn, { clientX: 0, clientY: 0, pointerType: 'mouse', button: 0 });
    fireEvent.pointerUp(btn, { clientX: 0, clientY: 0, pointerType: 'mouse' });
    expect(onTapRow).not.toHaveBeenCalled();
  });

  it('touch press on a paired screen sets touch-action none on rows', () => {
    render(<TicketCard {...base} card={card} tracker={createPressTracker()} onTapRow={() => {}} isScreen />);
    expect(screen.getByText('Set Dose').closest('button').style.touchAction).toBe('none');
  });

  it('rows and the card carry navigation identities', () => {
    const { container } = render(<TicketCard {...base} card={card} tracker={createPressTracker()} onTapRow={() => {}} />);
    expect(container.querySelector('[data-kds-card="o1"]')).not.toBeNull();
    expect(container.querySelector('[data-kds-nav="o1:0"]')).not.toBeNull();
    expect(container.querySelector('[data-kds-nav="o1:all"]')).not.toBeNull();
  });

  it('pointer down and up with no click marks the row once', () => {
    const onTapRow = vi.fn();
    render(<TicketCard {...base} card={card} tracker={createPressTracker()} onTapRow={onTapRow} />);
    const btn = screen.getByText('Set Dose').closest('button');
    fireEvent.pointerDown(btn, { clientX: 10, clientY: 10, pointerType: 'touch' });
    fireEvent.pointerUp(btn, { clientX: 12, clientY: 11, pointerType: 'touch' });
    expect(onTapRow).toHaveBeenCalledTimes(1);
    expect(onTapRow).toHaveBeenCalledWith(0);
  });

  it('release on a different item is not a tap and counts as lost', () => {
    const onTapRow = vi.fn();
    const tracker = createPressTracker();
    const two = { ...card, rows: [card.rows[0], { index: 1, quantity: 1, name: 'Vada', tappable: true, done: false }] };
    render(<TicketCard {...base} card={two} tracker={tracker} onTapRow={onTapRow} />);
    fireEvent.pointerDown(screen.getByText('Set Dose').closest('button'), { clientX: 10, clientY: 10, pointerType: 'touch' });
    fireEvent.pointerUp(screen.getByText('Vada').closest('button'), { clientX: 10, clientY: 60, pointerType: 'touch' });
    expect(onTapRow).not.toHaveBeenCalled();
    expect(tracker.lostCount()).toBe(1);
  });
});

describe('TicketCard in a board slot', () => {
  const long = {
    ...card,
    rows: ['Dosa', 'Vada', 'Idli', 'Chai', 'Upma'].map((name, index) => ({ index, quantity: 1, name, tappable: true, done: false })),
  };
  it('cut to visibleRows, with a "+N more" button that opens the full ticket', () => {
    const onMore = vi.fn();
    render(<TicketCard {...base} card={long} tracker={createPressTracker()} onTapRow={() => {}} visibleRows={2} moreCount={3} onMore={onMore} />);
    expect(screen.getByText('Dosa')).toBeInTheDocument();
    expect(screen.getByText('Vada')).toBeInTheDocument();
    expect(screen.queryByText('Idli')).toBeNull();
    const more = screen.getByRole('button', { name: /\+3 more/ });
    expect(more.className).toMatch(/min-h-\[38px\]/);
    expect(more.getAttribute('data-kds-nav')).toBe('o1:more');
    fireEvent.click(more);
    expect(onMore).toHaveBeenCalledTimes(1);
  });
  it('without a cut every row shows and there is no more button', () => {
    render(<TicketCard {...base} card={long} tracker={createPressTracker()} onTapRow={() => {}} />);
    expect(screen.getByText('Upma')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /more/ })).toBeNull();
  });
  it('fills its slot and never grows past it', () => {
    render(<TicketCard {...base} card={long} tracker={createPressTracker()} onTapRow={() => {}} fill />);
    const el = screen.getByTestId('kds-card-o1');
    expect(el.className).toMatch(/h-full/);
    expect(el.className).toMatch(/overflow-hidden/);
  });
});

describe('TicketCard look (approved mockup, 2026-10-09)', () => {
  const tokenCard = {
    order: { _id: 'o2', orderNumber: 'ORD-0100', tokenNumber: 51, isTakeaway: true, createdAt: new Date(Date.now() - 6 * 60000).toISOString(), orderType: 'counter' },
    rows: [{ index: 0, quantity: 2, name: 'Set Dose', instructions: 'extra chutney', tappable: true, done: false }],
    canFinish: true,
  };
  it('one header line: "#51" and "Takeaway · 6m"; no ORD / clock sub-line', () => {
    render(<TicketCard {...base} card={tokenCard} tracker={createPressTracker()} onTapRow={() => {}} fill />);
    const el = screen.getByTestId('kds-card-o2');
    expect(el).toHaveTextContent('#51');
    expect(el).toHaveTextContent('Takeaway · 6m');
    expect(el).not.toHaveTextContent('ORD');
  });
  it('on the board a long name wraps to three lines at most; the overlay (full) shows it all', () => {
    const { unmount } = render(<TicketCard {...base} card={tokenCard} tracker={createPressTracker()} onTapRow={() => {}} fill />);
    const row = screen.getByRole('button', { name: /Set Dose/ });
    expect(row.className).toMatch(/min-h-\[38px\]/);
    const name = row.querySelector('.line-clamp-3');
    expect(name).not.toBeNull();
    // `block` beside line-clamp overrides its display and turns the clamp off.
    expect(name.className).not.toMatch(/\bblock\b/);
    unmount();
    render(<TicketCard {...base} card={tokenCard} tracker={createPressTracker()} onTapRow={() => {}} full />);
    expect(screen.getByRole('button', { name: /Set Dose/ }).querySelector('.line-clamp-3')).toBeNull();
  });
});

describe('pressed look', () => {
  const noop = () => {};
  const press = { rows: [{ index: 0, name: 'Dosa', quantity: 1, tappable: true, done: false }], order: { _id: 'o1', orderNumber: 'ORD-1' }, canFinish: true };
  const renderIt = (props = {}) => render(<TicketCard card={press} tracker={createPressTracker()} onTapRow={noop} onAllDone={noop} {...props} />);

  it('shows from the moment the finger lands, without a render, and clears when it lifts', () => {
    renderIt();
    const row = screen.getByRole('button', { name: /Dosa/ });
    fireEvent.pointerDown(row, { clientX: 5, clientY: 5, pointerType: 'touch' });
    expect(row.hasAttribute('data-pressed')).toBe(true);
    expect(row.className).toMatch(/data-\[pressed\]:/);
    fireEvent.pointerUp(row, { clientX: 5, clientY: 5, pointerType: 'touch' });
    expect(row.hasAttribute('data-pressed')).toBe(false);
  });

  it('clears when the press is cancelled or the pointer leaves', () => {
    renderIt();
    const row = screen.getByRole('button', { name: /Dosa/ });
    fireEvent.pointerDown(row, { clientX: 5, clientY: 5, pointerType: 'touch' });
    fireEvent.pointerCancel(row);
    expect(row.hasAttribute('data-pressed')).toBe(false);
    fireEvent.pointerDown(row, { clientX: 5, clientY: 5, pointerType: 'mouse', button: 0 });
    fireEvent.pointerLeave(row);
    expect(row.hasAttribute('data-pressed')).toBe(false);
  });

  it('a button that would ignore the tap does not look pressed', () => {
    renderIt({ pending: [0] });
    const row = screen.getByRole('button', { name: /Dosa/ });
    fireEvent.pointerDown(row, { clientX: 5, clientY: 5, pointerType: 'touch' });
    expect(row.hasAttribute('data-pressed')).toBe(false);
  });
});

describe('ticket colours', () => {
  const noop = () => {};
  const card = (order = {}) => ({ rows: [{ index: 0, name: 'Dosa', quantity: 1, tappable: true, done: false }], order: { _id: 'o1', orderNumber: 'ORD-1', orderType: 'counter', ...order }, canFinish: true });
  const renderIt = (order, colors) => render(<TicketCard card={card(order)} colors={colors} tracker={createPressTracker()} onTapRow={noop} onAllDone={noop} />);

  it('off: no band and no paid tag, the ticket is as it is today', () => {
    renderIt({ payment: { status: 'paid' } }, undefined);
    expect(screen.queryByTestId('kds-ticket-band')).toBeNull();
    expect(screen.queryByText(/paid/i)).toBeNull();
  });

  it('on: the band carries the colour, and says PAID', () => {
    renderIt({ payment: { status: 'paid' } }, { enabled: true, counter: 'red' });
    expect(screen.getByTestId('kds-ticket-band').style.backgroundColor).toBeTruthy();
    expect(screen.getByText('PAID')).toBeInTheDocument();
  });

  it('on: says NOT PAID', () => {
    renderIt({ payment: { status: 'pending' } }, { enabled: true });
    expect(screen.getByText('NOT PAID')).toBeInTheDocument();
  });

  it('the wait time can never be cut off: only the order type shortens', () => {
    renderIt({ createdAt: new Date(Date.now() - 45 * 60000).toISOString(), orderType: 'dine_in', tableNumber: 12 }, { enabled: true });
    const wait = screen.getByTestId('kds-ticket-wait');
    expect(wait).toHaveTextContent('45m');
    expect(wait.className).toMatch(/shrink-0/);
    expect(wait.className).not.toMatch(/truncate/);
    expect(screen.getByText('Dine-in T12').className).toMatch(/truncate/);
  });

  it('takes the same height as the plain header, so boardPages budgets stay right', () => {
    renderIt({}, { enabled: true });
    const band = screen.getByTestId('kds-ticket-band');
    // Replaces p-2's 8 px above + the h-6 header: h-8 pulled up by -mt-2, same mb-1 below.
    expect(band.className).toMatch(/\bh-8\b/);
    expect(band.className).toMatch(/-mt-2/);
    expect(band.className).toMatch(/\bmb-1\b/);
  });
});

describe('unpaid ring', () => {
  const noop = () => {};
  const card = (order = {}) => ({ rows: [{ index: 0, name: 'Dosa', quantity: 1, tappable: true, done: false }], order: { _id: 'o1', orderNumber: 'ORD-1', orderType: 'counter', ...order }, canFinish: true });
  const ringed = (order, unpaidRing = true, extra = {}) => {
    const { unmount } = render(<TicketCard card={card(order)} unpaidRing={unpaidRing} tracker={createPressTracker()} onTapRow={noop} onAllDone={noop} {...extra} />);
    const has = screen.getByTestId('kds-card-o1').hasAttribute('data-unpaid');
    unmount();
    return has;
  };

  it('every kind of unpaid order gets it', () => {
    for (const order of [{ orderType: 'dine_in' }, { isTakeaway: true }, { orderType: 'delivery' }, { intake: 'kiosk' }, { source: 'swiggy', orderType: 'delivery' }]) {
      expect(ringed({ ...order, payment: { status: 'pending' } }), JSON.stringify(order)).toBe(true);
    }
  });

  it('every kind of paid order does not', () => {
    for (const order of [{ orderType: 'dine_in' }, { isTakeaway: true }, { orderType: 'delivery' }, { intake: 'kiosk' }]) {
      expect(ringed({ ...order, payment: { status: 'paid' } }), JSON.stringify(order)).toBe(false);
    }
  });

  it('an order with no payment record, or a failed or refunded one, counts as unpaid', () => {
    expect(ringed({})).toBe(true);
    expect(ringed({ payment: { status: 'failed' } })).toBe(true);
    expect(ringed({ payment: { status: 'refunded' } })).toBe(true);
  });

  it('off by default', () => {
    render(<TicketCard card={card({ payment: { status: 'pending' } })} tracker={createPressTracker()} onTapRow={noop} onAllDone={noop} />);
    expect(screen.getByTestId('kds-card-o1').hasAttribute('data-unpaid')).toBe(false);
  });

  it('works with or without ticket colours, and draws without changing the layout', () => {
    expect(ringed({ payment: { status: 'pending' } }, true, { colors: { enabled: true } })).toBe(true);
    render(<TicketCard card={card({ payment: { status: 'pending' } })} unpaidRing tracker={createPressTracker()} onTapRow={noop} onAllDone={noop} fill />);
    // An outline, not a border or an outer ring: it takes no space, so boardPages'
    // budget holds, and the slot's overflow-hidden cannot clip it.
    expect(screen.getByTestId('kds-card-o1').className).toMatch(/outline-4/);
    expect(screen.getByTestId('kds-card-o1').className).toMatch(/-outline-offset-4/);
  });
});

