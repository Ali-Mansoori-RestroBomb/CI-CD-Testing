import { render, screen, fireEvent, within } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import CafeView from '../CafeView.jsx';

vi.mock('../../../api/orders.js', () => ({ markItemsServed: vi.fn() }));

/**
 * The staff Pickup Board (the /pos Pickup tab — KitchenDisplay -> CafeView for
 * cafe/qsr) already renders item.instructions on its "Making Now" singles cards
 * (CafeView.jsx ~263, ~361), but two other lanes never did: the Queue column's
 * boardQueue list (~221, queue_board mode) and the Ready lane's per-item list
 * when spot-serve is on (~315 queue_board Column 3, ~428 Make Next). A note
 * typed at punch ("no onion") silently never reached a barista reading either
 * lane.
 */
let seq = 0;
const single = (name, qty = 1, instructions) => {
  const id = `o-${++seq}`;
  return {
    orderId: id,
    order: { _id: id, orderNumber: `ORD-${seq}`, status: 'received', createdAt: new Date().toISOString(), items: [] },
    items: [{ name, quantity: qty, menuItemId: `mi-${name}`, instructions }],
    madeItems: [],
  };
};

const readyOrder = (itemsWithNotes) => {
  const id = `o-${++seq}`;
  return {
    _id: id,
    orderNumber: `ORD-${seq}`,
    status: 'ready',
    orderType: 'counter',
    createdAt: new Date().toISOString(),
    items: itemsWithNotes,
  };
};

function renderQueueBoard({ singles = [], queued = [], orders = [], chefCount = 4, spotServe = false }) {
  const utils = render(
    <MemoryRouter>
      <CafeView
        orders={orders}
        cafeMakeNext={{ batches: [], singles, queued, doneToday: 0 }}
        loading={false}
        error=""
        labels={{ kitchen: 'Kitchen', table: 'Table' }}
        counterMode
        chefCount={chefCount}
        boardV2
        spotServe={spotServe}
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

function renderMakeNext({ orders = [], spotServe = false }) {
  return render(
    <MemoryRouter>
      <CafeView
        orders={orders}
        cafeMakeNext={{ batches: [], singles: [], queued: [], doneToday: 0 }}
        loading={false}
        error=""
        labels={{ kitchen: 'Kitchen', table: 'Table' }}
        counterMode
        spotServe={spotServe}
        markCafeItemsDone={vi.fn()}
        updateStatus={vi.fn()}
        kitchenReject={vi.fn()}
        bulkStart={vi.fn()}
        restaurantId="r1"
        fetchOrders={vi.fn()}
      />
    </MemoryRouter>
  );
}

describe('CafeView — item notes reach the Queue and Ready lanes', () => {
  it('Queue column (queue_board) renders a note on an overflow single', () => {
    // boardQueue = overflowSingles + filteredQueued: 6 singles at chefCount=4
    // pushes the LAST two past capacity into Queue — put the noted item there.
    const singles = [
      single('Drink0'), single('Drink1'), single('Drink2'), single('Drink3'),
      single('Drink4', 1, 'oat milk'), single('Drink5'),
    ];
    renderQueueBoard({ singles, chefCount: 4 });
    const heading = screen.getByRole('heading', { name: /^Queue/i });
    const column = within(heading.closest('div').parentElement);
    expect(column.getByText('oat milk')).toBeInTheDocument();
  });

  it('Queue column renders nothing extra when the item has no note', () => {
    const singles = [single('Drink0'), single('Drink1'), single('Drink2'), single('Drink3'), single('Drink4')];
    renderQueueBoard({ singles, chefCount: 4 });
    const heading = screen.getByRole('heading', { name: /^Queue/i });
    const column = within(heading.closest('div').parentElement);
    expect(column.queryByText(/oat milk/)).not.toBeInTheDocument();
  });

  it('Ready lane (queue_board, spot-serve) renders a note on a ready order item', () => {
    const order = readyOrder([{ name: 'Latte', quantity: 1, menuItemId: 'm1', served: false, instructions: 'extra hot' }]);
    renderQueueBoard({ orders: [order], spotServe: true });
    const heading = screen.getByRole('heading', { name: /Call Pickup/i });
    const column = within(heading.closest('div').parentElement);
    expect(column.getByText('extra hot')).toBeInTheDocument();
  });

  it('Ready lane (Make Next, spot-serve) renders a note on a ready order item', () => {
    const order = readyOrder([{ name: 'Latte', quantity: 1, menuItemId: 'm1', served: false, instructions: 'less ice' }]);
    renderMakeNext({ orders: [order], spotServe: true });
    const heading = screen.getByRole('heading', { name: /^Ready/i });
    const column = within(heading.closest('div').parentElement);
    expect(column.getByText('less ice')).toBeInTheDocument();
  });
});
