/**
 * CafeViewMadeItems.test.jsx
 *
 * TDD for the "Make Next" made-items fix: ticking an item used to make it
 * vanish from the card with no cursor/toast/undo, and a partial quantity
 * (×2 Cappuccino, 1 made) re-rendered as ×1 — indistinguishable from an
 * order that only ever wanted one.
 *
 * Fix: the outstanding list stays exactly as-is; a dimmed "made" section
 * renders below it on the SAME card, honest about counts. Both render
 * sites — Make Next grid (~line 332) and Queue Board "Making Now" column
 * (~line 236) — must show it; this test covers both so neither can be
 * missed silently.
 *
 * DONE ALL must only ever act on outstanding items (single.items), never
 * on already-made ones.
 */
import { render, screen, fireEvent, within } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { MemoryRouter } from 'react-router-dom';

// --- mocks ------------------------------------------------------------------

vi.mock('../../../api/orders.js', () => ({
  markItemsServed: vi.fn(() => Promise.resolve({ servedOrderIds: [] })),
}));

vi.mock('../../../api/axiosInstance.js', () => ({
  default: { get: vi.fn(() => Promise.resolve({ data: { orders: [], batches: [], singles: [], queued: [] } })) },
}));

vi.mock('../components/KdsOrderHeadline.jsx', () => ({
  default: ({ order }) => <span>{order?.orderNumber}</span>,
}));
vi.mock('../components/BatchCard.jsx', () => ({
  default: () => <div data-testid="batch-card" />,
}));
vi.mock('../../../components/ui/Card.jsx', () => ({
  default: ({ children, className }) => <div className={className}>{children}</div>,
}));
vi.mock('../../../components/ui/Button.jsx', () => ({
  default: ({ children, onClick, className }) => <button onClick={onClick} className={className}>{children}</button>,
}));
vi.mock('../../../components/ui/Alert.jsx', () => ({ default: ({ children }) => <div>{children}</div> }));
vi.mock('../../../components/ui/PageHeader.jsx', () => ({ default: ({ title }) => <div>{title}</div> }));
vi.mock('../../../components/ui/Badge.jsx', () => ({ default: ({ children }) => <span>{children}</span> }));
vi.mock('../../../components/ui/EmptyState.jsx', () => ({ default: ({ title }) => <div>{title}</div> }));
vi.mock('../../../components/ui/Skeleton.jsx', () => ({ default: () => <div /> }));
vi.mock('../../../components/icons/index.jsx', () => ({ IconKitchen: () => <svg /> }));
vi.mock('../kitchenUtils.js', () => ({
  kdsCounterDisplay: () => null,
  elapsed: () => '2m',
  TICK_MS: 60000,
  playOverdueBeep: vi.fn(),
  getMinutesRemaining: () => 5,
}));

// ---------------------------------------------------------------------------

import CafeView from '../CafeView.jsx';

function makeOrder(overrides = {}) {
  return {
    _id: 'o1',
    orderNumber: 'ORD-0001',
    status: 'preparing',
    orderType: 'counter',
    version: 1,
    items: [
      { name: 'Cappuccino', quantity: 2, preparedQty: 1, menuItemId: 'm1' },
      { name: 'Croissant', quantity: 1, preparedQty: 0, menuItemId: 'm2' },
    ],
    isTakeaway: false,
    ...overrides,
  };
}

// Same line (×2 Cappuccino, itemIndex 0), split honestly by quantity: 1
// still outstanding, 1 already made.
function makeSingle(order) {
  return {
    orderId: order._id,
    order,
    items: [{ orderId: order._id, itemIndex: 0, quantity: 1, name: 'Cappuccino', menuItemId: 'm1' }],
    madeItems: [{ orderId: order._id, itemIndex: 0, quantity: 1, name: 'Cappuccino', menuItemId: 'm1' }],
  };
}

// Two distinct lines so the DONE-ALL assertion is structurally meaningful:
// Cappuccino is fully made (only in madeItems), Croissant is fully
// outstanding (only in items) — nothing here is accidentally identical.
function makeMixedOrderAndSingle() {
  const order = {
    _id: 'o2',
    orderNumber: 'ORD-0002',
    status: 'preparing',
    orderType: 'counter',
    version: 1,
    items: [
      { name: 'Cappuccino', quantity: 1, preparedQty: 1, menuItemId: 'm1' },
      { name: 'Croissant', quantity: 1, preparedQty: 0, menuItemId: 'm2' },
    ],
    isTakeaway: false,
  };
  const single = {
    orderId: order._id,
    order,
    items: [{ orderId: order._id, itemIndex: 1, quantity: 1, name: 'Croissant', menuItemId: 'm2' }],
    madeItems: [{ orderId: order._id, itemIndex: 0, quantity: 1, name: 'Cappuccino', menuItemId: 'm1' }],
  };
  return { order, single };
}

function defaultProps(orders, cafeMakeNext, extraProps = {}) {
  return {
    orders,
    cafeMakeNext: cafeMakeNext ?? { batches: [], singles: [], queued: [], doneToday: 0 },
    loading: false,
    error: null,
    labels: { kitchen: 'Kitchen', table: 'Table', served: 'Served' },
    counterMode: true,
    stations: [],
    activeStation: 'All',
    setActiveStation: vi.fn(),
    markCafeItemsDone: vi.fn(),
    updateStatus: vi.fn(),
    kitchenReject: vi.fn(),
    bulkStart: vi.fn(),
    spotServe: false,
    restaurantId: 'r1',
    fetchOrders: vi.fn(),
    ...extraProps,
  };
}

function renderView(props) {
  return render(
    <MemoryRouter>
      <CafeView {...props} />
    </MemoryRouter>
  );
}

// ---------------------------------------------------------------------------

describe('CafeView made-items section', () => {
  beforeEach(() => vi.clearAllMocks());

  it('Make Next grid: shows outstanding and made lines with honest, separate counts', () => {
    const order = makeOrder();
    const single = makeSingle(order);
    renderView(defaultProps([order], { batches: [], singles: [single], queued: [], doneToday: 0 }));

    // Made section: dimmed line, honest count — ×1 made (not "×2", not "1 of 2").
    const madeSections = screen.getAllByTestId('made-items');
    expect(madeSections).toHaveLength(1);
    expect(within(madeSections[0]).getByText(/×1\s*Cappuccino/)).toBeInTheDocument();
    expect(within(madeSections[0]).getByText(/^made$/i)).toBeInTheDocument();
    expect(screen.queryByText(/1 of 2/i)).not.toBeInTheDocument();

    // Outstanding line unchanged: still reads ×1 (the remaining cup), never
    // the original ×2 the order was placed for.
    expect(screen.getByText('×1')).toBeInTheDocument();
    expect(screen.queryByText('×2')).not.toBeInTheDocument();
  });

  it('Queue Board "Making Now" column: also shows the made section (both render sites)', () => {
    const order = makeOrder();
    const single = makeSingle(order);
    renderView(defaultProps([order], { batches: [], singles: [single], queued: [], doneToday: 0 }));

    fireEvent.click(screen.getByRole('button', { name: /queue board/i }));

    const madeSections = screen.getAllByTestId('made-items');
    expect(madeSections).toHaveLength(1);
    expect(within(madeSections[0]).getByText(/×1\s*Cappuccino/)).toBeInTheDocument();
    expect(within(madeSections[0]).getByText(/^made$/i)).toBeInTheDocument();

    // Outstanding line (this render site keeps qty+name in one text node) is
    // untouched and distinct from the made one.
    const cappuccinoLines = screen.getAllByText(/×1\s*Cappuccino/);
    expect(cappuccinoLines).toHaveLength(2); // one outstanding, one made
  });

  it('DONE ALL sends only the outstanding items, never the made ones', () => {
    const { order, single } = makeMixedOrderAndSingle();
    const markCafeItemsDone = vi.fn();
    renderView(defaultProps([order], { batches: [], singles: [single], queued: [], doneToday: 0 }, { markCafeItemsDone }));

    fireEvent.click(screen.getByRole('button', { name: /done all/i }));

    expect(markCafeItemsDone).toHaveBeenCalledTimes(1);
    const sentItems = markCafeItemsDone.mock.calls[0][0];
    expect(sentItems).toEqual(single.items);
    expect(sentItems.some((i) => i.name === 'Cappuccino')).toBe(false);
  });

  it('a ticket with nothing made shows no "made" section at all', () => {
    const order = makeOrder({ items: [{ name: 'Croissant', quantity: 1, preparedQty: 0, menuItemId: 'm2' }] });
    const single = {
      orderId: order._id,
      order,
      items: [{ orderId: order._id, itemIndex: 0, quantity: 1, name: 'Croissant', menuItemId: 'm2' }],
      madeItems: [],
    };
    renderView(defaultProps([order], { batches: [], singles: [single], queued: [], doneToday: 0 }));

    expect(screen.queryByTestId('made-items')).not.toBeInTheDocument();
  });
});
