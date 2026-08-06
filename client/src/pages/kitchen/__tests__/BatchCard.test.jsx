// Per-line "done" on a merged batch.
//
// A batch is the same dish pulled from several orders/tables. Before this, the
// only control was DONE ALL — so finishing table 4's cup meant marking table 9's
// ready too, and that order went to the pickup board un-made.

import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import BatchCard, { entryKey } from '../components/BatchCard.jsx';

const ENTRIES = [
  { orderId: 'o1', orderNumber: 'ORD-0001', itemIndex: 0, quantity: 2 },
  { orderId: 'o2', orderNumber: 'ORD-0002', itemIndex: 1, quantity: 1 },
  { orderId: 'o3', orderNumber: 'ORD-0003', itemIndex: 0, quantity: 3 },
];
const BATCH = { key: 'm1_', name: 'Masala Chai', totalQty: 6, entries: ENTRIES };

const orderMap = new Map([
  ['o1', { _id: 'o1', tableNumber: '4' }],
  ['o2', { _id: 'o2', tableNumber: '7' }],
  ['o3', { _id: 'o3', tableNumber: '9' }],
]);

const label = (e) => `#${e.orderNumber}`;

const setup = (props = {}) => {
  const onDone = vi.fn();
  render(<BatchCard batch={BATCH} orderMap={orderMap} onDone={onDone} entryLabel={label} {...props} />);
  return onDone;
};

const tick = (orderNumber) =>
  fireEvent.click(screen.getByRole('checkbox', { name: new RegExp(orderNumber, 'i') }));

describe('BatchCard', () => {
  it('gives every merged line its own checkbox', () => {
    setup();
    expect(screen.getAllByRole('checkbox')).toHaveLength(3);
  });

  it('marks ONLY the ticked lines done', () => {
    const onDone = setup();
    tick('ORD-0002');
    fireEvent.click(screen.getByRole('button', { name: /done \(1\)/i }));
    expect(onDone).toHaveBeenCalledWith([ENTRIES[1]]);
  });

  it('marks several ticked lines in one go, leaving the rest making', () => {
    const onDone = setup();
    tick('ORD-0001');
    tick('ORD-0003');
    fireEvent.click(screen.getByRole('button', { name: /done \(2\)/i }));
    expect(onDone).toHaveBeenCalledWith([ENTRIES[0], ENTRIES[2]]);
  });

  it('still marks the WHOLE batch when nothing is ticked — the common case stays one tap', () => {
    const onDone = setup();
    expect(screen.getByRole('button', { name: /done all/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /done all/i }));
    expect(onDone).toHaveBeenCalledWith(ENTRIES);
  });

  it('un-ticking a line takes it back out of the selection', () => {
    const onDone = setup();
    tick('ORD-0001');
    tick('ORD-0001');
    expect(screen.getByRole('button', { name: /done all/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /done all/i }));
    expect(onDone).toHaveBeenCalledWith(ENTRIES);
  });

  it('clears the ticks after submitting, so the next batch does not inherit them', () => {
    const onDone = setup();
    tick('ORD-0002');
    fireEvent.click(screen.getByRole('button', { name: /done \(1\)/i }));
    expect(screen.getByRole('button', { name: /done all/i })).toBeInTheDocument();
    expect(screen.getAllByRole('checkbox').every((c) => !c.checked)).toBe(true);
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('shows which table each merged line belongs to — that is what makes ticking one meaningful', () => {
    setup();
    expect(screen.getByText('T4')).toBeInTheDocument();
    expect(screen.getByText('T7')).toBeInTheDocument();
    expect(screen.getByText('T9')).toBeInTheDocument();
  });

  it('omits the table chip for counter orders that have no table', () => {
    render(
      <BatchCard
        batch={{ ...BATCH, entries: [ENTRIES[0]] }}
        orderMap={new Map([['o1', { _id: 'o1' }]])}
        onDone={vi.fn()}
        entryLabel={label}
      />
    );
    expect(screen.queryByText(/^T/)).toBeNull();
  });

  it('keeps the touch target at 44px — this is a kitchen screen', () => {
    setup();
    const row = screen.getByRole('checkbox', { name: /ORD-0001/i }).closest('label');
    expect(row.className).toMatch(/min-h-\[44px\]/);
  });

  it('renders both the roomy and the compact variant', () => {
    const { unmount } = render(
      <BatchCard batch={BATCH} orderMap={orderMap} onDone={vi.fn()} entryLabel={label} compact />
    );
    expect(screen.getAllByRole('checkbox')).toHaveLength(3);
    unmount();
  });
});

describe('entryKey', () => {
  it('identifies a line by order AND item index, not by position', () => {
    // Position shifts the moment a sibling is marked done and the list re-flows,
    // which would silently move the tick onto a different table's cup.
    expect(entryKey({ orderId: 'o1', itemIndex: 0 })).toBe('o1:0');
    expect(entryKey({ orderId: 'o1', itemIndex: 1 })).not.toBe(entryKey({ orderId: 'o1', itemIndex: 0 }));
  });

  it('separates two lines of the same dish inside one order', () => {
    expect(entryKey({ orderId: 'o1', itemIndex: 2 })).toBe('o1:2');
  });
});
