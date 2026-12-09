/**
 * cafeServeLifecycle.test.jsx
 *
 * TDD for two serve-lifecycle bugs in CafeView:
 *   (a) A `ready` order appears in the Ready lane, NOT labelled as served.
 *   (b) After status transitions to `served`, the card is removed from ALL
 *       visible lanes (Ready + Making Now + Queue) — no stale lingering.
 *
 * The hook-level fix (useKitchenOrders socket handler removes served orders
 * from state) means a served order must never reach CafeView's props via
 * the live path. The component-level guard in CafeView ensures that even
 * if a served order does slip into the `orders` or `cafeMakeNext.singles`
 * props (e.g. during a race-condition window), it never renders.
 */
import { render, screen, act } from '@testing-library/react';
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
    status: 'ready',
    orderType: 'counter',
    version: 1,
    items: [{ name: 'Espresso', quantity: 1, served: false, menuItemId: 'm1' }],
    isTakeaway: false,
    ...overrides,
  };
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

describe('CafeView serve lifecycle', () => {
  beforeEach(() => vi.clearAllMocks());

  // -------------------------------------------------------------------------
  // (a) Ready lane — order appears in Ready, not marked as served
  // -------------------------------------------------------------------------
  it('(a) a ready order appears in the Ready lane and is NOT shown as served', () => {
    renderView(defaultProps([makeOrder({ status: 'ready' })]));

    expect(screen.getByText('ORD-0001')).toBeInTheDocument();
    // No struck "Served" label when spotServe is false
    expect(screen.queryByText(/^Served$/i)).not.toBeInTheDocument();
  });

  // -------------------------------------------------------------------------
  // (b) Ready lane — served order must be removed after status transition
  // -------------------------------------------------------------------------
  it('(b) after order transitions to `served`, it is removed from the Ready lane', () => {
    const { rerender } = renderView(
      defaultProps([makeOrder({ status: 'ready' })])
    );

    expect(screen.getByText('ORD-0001')).toBeInTheDocument();

    act(() => {
      rerender(
        <MemoryRouter>
          <CafeView {...defaultProps([makeOrder({ status: 'served' })])} />
        </MemoryRouter>
      );
    });

    expect(screen.queryByText('ORD-0001')).toBeNull();
  });

  // -------------------------------------------------------------------------
  // (b2) Defensive: served order in `orders` prop must never render
  // -------------------------------------------------------------------------
  it('(b2) served order in orders prop is never rendered in any lane', () => {
    renderView(defaultProps([makeOrder({ status: 'served' })]));
    expect(screen.queryByText('ORD-0001')).toBeNull();
  });

  // -------------------------------------------------------------------------
  // (c) Making Now lane — a served order that slips into cafeMakeNext.singles
  //     (race-condition window) must NOT be shown in the Making Now column.
  //     This is the component-level guard that was MISSING before the fix.
  // -------------------------------------------------------------------------
  it('(c) served order in cafeMakeNext.singles is NOT shown in Making Now lane', () => {
    const servedOrder = makeOrder({ status: 'served' });
    // Simulate the race: orders is empty (served order already removed by hook),
    // but cafeMakeNext.singles still contains a stale entry for the served order.
    const staleCafeMakeNext = {
      batches: [],
      singles: [
        {
          orderId: 'o1',
          order: servedOrder,
          items: [{ name: 'Espresso', quantity: 1, menuItemId: 'm1' }],
        },
      ],
      queued: [],
      doneToday: 1,
    };
    renderView(defaultProps([], staleCafeMakeNext));

    // ORD-0001 must not appear anywhere — the "Making Now" lane must filter
    // singles whose order.status === 'served'.
    expect(screen.queryByText('ORD-0001')).toBeNull();
  });

  // -------------------------------------------------------------------------
  // (d) Queue lane — a served order that slips into cafeMakeNext.queued
  //     (race-condition window) must NOT be shown in the Queue lane.
  // -------------------------------------------------------------------------
  it('(d) served order in cafeMakeNext.queued is NOT shown in the Queue lane', () => {
    const servedOrder = makeOrder({ status: 'served' });
    // Simulate the race: orders is empty (served order already removed by hook),
    // but cafeMakeNext.queued still contains a stale entry for the served order.
    const staleCafeMakeNext = {
      batches: [],
      singles: [],
      queued: [
        {
          orderId: 'o1',
          order: servedOrder,
          items: [{ name: 'Espresso', quantity: 1, menuItemId: 'm1' }],
        },
      ],
      doneToday: 1,
    };
    renderView(defaultProps([], staleCafeMakeNext));

    // ORD-0001 must not appear anywhere — the Queue lane must filter
    // entries whose order.status is terminal (served/cancelled/etc).
    expect(screen.queryByText('ORD-0001')).toBeNull();
  });
});
