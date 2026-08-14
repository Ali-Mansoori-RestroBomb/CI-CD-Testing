import { render, screen, fireEvent, within } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import CafeView from '../CafeView.jsx';

vi.mock('../../../api/orders.js', () => ({ markItemsServed: vi.fn() }));

/**
 * The Queue Board's first column was fed by `queued`, which the server defines as
 * singleOrderEntries.slice(8) — orders past the EIGHTH single. A cafe almost never
 * has nine open single-item orders, so the column read "Queue (0) / Empty" while
 * the board was full of work. "Queue" there meant make-next overflow, not orders
 * waiting.
 *
 * It now splits on kitchen capacity, the same idea RailView already uses
 * (fireOrders = activeOrders.slice(0, chefCount)): as many cards as there are
 * hands, everything else queues.
 */
let seq = 0;
const single = (name, qty = 1) => {
  const id = `o-${++seq}`;
  return {
    orderId: id,
    order: { _id: id, orderNumber: `ORD-${seq}`, status: 'received', createdAt: new Date().toISOString(), items: [] },
    items: [{ name, quantity: qty, menuItemId: `mi-${name}` }],
    madeItems: [],
  };
};

function renderBoard({ singles = [], batches = [], queued = [], chefCount = 4, boardV2 = true }) {
  const utils = render(
    <MemoryRouter>
      <CafeView
        orders={[]}
        cafeMakeNext={{ batches, singles, queued, doneToday: 0 }}
        loading={false}
        error=""
        labels={{ kitchen: 'Kitchen' }}
        counterMode
        chefCount={chefCount}
        boardV2={boardV2}
        markCafeItemsDone={vi.fn()}
        updateStatus={vi.fn()}
        kitchenReject={vi.fn()}
        bulkStart={vi.fn()}
        restaurantId="r1"
        fetchOrders={vi.fn()}
      />
    </MemoryRouter>
  );
  fireEvent.click(screen.getByRole('button', { name: /queue board/i }));
  return utils;
}

/** The column whose heading starts with `name`, as a queryable scope. */
const column = (name) => {
  const heading = screen.getByRole('heading', { name: new RegExp(`^${name}`, 'i') });
  return within(heading.closest('div').parentElement);
};

const countIn = (name) =>
  Number(screen.getByRole('heading', { name: new RegExp(`^${name}`, 'i') })
    .textContent.match(/\((\d+)\)/)[1]);

describe('Queue Board — the column actually fills', () => {
  it('queues the orders beyond kitchen capacity', () => {
    // Six waiting orders, four pairs of hands. The old code showed Queue (0).
    renderBoard({ singles: Array.from({ length: 6 }, (_, i) => single(`Drink${i}`)), chefCount: 4 });
    expect(countIn('Making Now')).toBe(4);
    expect(countIn('Queue')).toBe(2);
  });

  it('does not say Empty while there is work waiting', () => {
    renderBoard({ singles: Array.from({ length: 6 }, (_, i) => single(`Drink${i}`)), chefCount: 4 });
    expect(column('Queue').queryByText(/^Empty$/)).toBeNull();
  });

  it('shows Empty only when nothing is actually waiting', () => {
    renderBoard({ singles: [single('Latte'), single('Muffin')], chefCount: 4 });
    expect(countIn('Queue')).toBe(0);
    expect(column('Queue').getByText(/^Empty$/)).toBeTruthy();
  });

  it('still honours the server overflow list', () => {
    // `queued` is what the server already pushed past its own singles cap; it has
    // to land in the same column rather than being replaced by the new split.
    renderBoard({ singles: [single('Latte')], queued: [single('Cortado'), single('Bun')], chefCount: 4 });
    expect(countIn('Queue')).toBe(2);
  });

  it('never loses an order between the two columns', () => {
    const singles = Array.from({ length: 7 }, (_, i) => single(`Drink${i}`));
    const queued = [single('Extra')];
    renderBoard({ singles, queued, chefCount: 3 });
    expect(countIn('Making Now') + countIn('Queue')).toBe(8);
  });

  it('keeps a batch in Making Now — pooled items are the priority', () => {
    const batches = [{ key: 'k-latte', name: 'Latte', totalQty: 3, orderIds: ['x'], entries: [{ orderId: 'x', itemIndex: 0, quantity: 3 }] }];
    renderBoard({ batches, singles: [single('Muffin')], chefCount: 4 });
    expect(countIn('Making Now')).toBe(2);
  });

  it('leaves room for at least one single even when batches fill the hands', () => {
    // Otherwise a counter with three batches and one chef shows no tickets at all.
    const batches = Array.from({ length: 5 }, (_, i) => ({
      key: `k-${i}`, name: `Item${i}`, totalQty: 2, orderIds: ['x'],
      entries: [{ orderId: 'x', itemIndex: 0, quantity: 2 }],
    }));
    renderBoard({ batches, singles: [single('Muffin')], chefCount: 2 });
    expect(countIn('Making Now')).toBeGreaterThan(5);
  });

  it('falls back to a sane capacity when chefCount is not supplied', () => {
    renderBoard({ singles: Array.from({ length: 9 }, (_, i) => single(`D${i}`)), chefCount: undefined });
    expect(countIn('Making Now')).toBeGreaterThan(0);
    expect(countIn('Queue')).toBeGreaterThan(0);
  });
});

describe('Make Next view is untouched', () => {
  it('still lists every single, regardless of capacity', () => {
    render(
      <MemoryRouter>
        <CafeView
          orders={[]}
          cafeMakeNext={{ batches: [], singles: Array.from({ length: 6 }, (_, i) => single(`Drink${i}`)), queued: [], doneToday: 0 }}
          loading={false} error="" labels={{ kitchen: 'Kitchen' }} counterMode chefCount={2}
          markCafeItemsDone={vi.fn()} updateStatus={vi.fn()} kitchenReject={vi.fn()} bulkStart={vi.fn()}
          restaurantId="r1" fetchOrders={vi.fn()}
        />
      </MemoryRouter>
    );
    // Default view — the capacity split is a Queue Board concern only.
    for (let i = 0; i < 6; i++) expect(screen.getAllByText(new RegExp(`Drink${i}`)).length).toBeGreaterThan(0);
  });
});

describe('without the flag the columns are exactly what they were', () => {
  // The old split left Queue fed only by the server's past-the-8th-single
  // overflow, so it read Empty on a busy counter. That is a bug — but a store
  // that was never piloted must not find its board rearranged by a deploy.
  it('keeps every single in Making Now regardless of capacity', () => {
    renderBoard({ singles: Array.from({ length: 6 }, (_, i) => single(`Drink${i}`)), chefCount: 4, boardV2: false });
    expect(countIn('Making Now')).toBe(6);
    expect(countIn('Queue')).toBe(0);
  });

  it('still shows the server overflow in Queue, as before', () => {
    renderBoard({ singles: [single('Latte')], queued: [single('Cortado')], chefCount: 4, boardV2: false });
    expect(countIn('Making Now')).toBe(1);
    expect(countIn('Queue')).toBe(1);
  });

  it('loses no order either way', () => {
    const singles = Array.from({ length: 7 }, (_, i) => single(`D${i}`));
    renderBoard({ singles, queued: [single('Extra')], chefCount: 3, boardV2: false });
    expect(countIn('Making Now') + countIn('Queue')).toBe(8);
  });
});
