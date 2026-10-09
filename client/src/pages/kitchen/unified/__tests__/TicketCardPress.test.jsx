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
  it('on the board a row is one truncated line; the overlay (full) wraps it', () => {
    const { unmount } = render(<TicketCard {...base} card={tokenCard} tracker={createPressTracker()} onTapRow={() => {}} fill />);
    const row = screen.getByRole('button', { name: /Set Dose/ });
    expect(row.className).toMatch(/h-\[38px\]/);
    expect(row.querySelector('.truncate')).not.toBeNull();
    unmount();
    render(<TicketCard {...base} card={tokenCard} tracker={createPressTracker()} onTapRow={() => {}} full />);
    expect(screen.getByRole('button', { name: /Set Dose/ }).querySelector('.truncate')).toBeNull();
  });
});
