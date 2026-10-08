import { StrictMode } from 'react';
import { render, screen, fireEvent, waitFor, act, within } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
// Fix round 1 item 4: the server now answers every kds/done with `kdsTouched`
// (what it actually ticked) — the default mock echoes back the requested
// indexes, the same thing a single, unfiltered tap really gets back. Tests
// that need a different answer (a station-scoped tap, an order that became
// ready, an aggregator order) override with mockResolvedValueOnce.
vi.mock('../../../../api/kds.js', () => ({
  kdsDone: vi.fn((rid, orderId, { itemIndexes } = {}) =>
    Promise.resolve({ _id: orderId, status: 'preparing', kdsTouched: Array.isArray(itemIndexes) ? itemIndexes : [] })),
  kdsDoneMany: vi.fn(() => Promise.resolve({ orders: [], failed: [] })),
  kdsUndo: vi.fn(() => Promise.resolve({})),
  kdsServe: vi.fn(() => Promise.resolve({})),
}));
import { kdsDone, kdsDoneMany, kdsUndo, kdsServe } from '../../../../api/kds.js';
import UnifiedBoard from '../UnifiedBoard.jsx';

const S = { readyClearMinutes: 3, batchSameItems: false, stationSplit: true, serveStep: false };
const order = (id, items, extra = {}) => ({ _id: id, orderNumber: `ORD-${id}`, tokenNumber: Number(id.replace(/\D/g, '')) || 1, status: 'received',
  createdAt: new Date().toISOString(), orderType: 'counter', items, ...extra });
const line = (name, extra = {}) => ({ name, quantity: 1, preparedQty: 0, menuItemId: name, kdsStation: null, ...extra });
const renderBoard = (props) => render(<UnifiedBoard restaurantId="r1" settings={S} fetchOrders={vi.fn()} updateStatus={vi.fn()} labels={{}} {...props} />);

// The dashboard renders inside <React.StrictMode> (client/src/main.jsx), which in
// development mounts every component, unmounts it and mounts it again. A
// mounted-ref that is only ever set false in a cleanup stays false after that, so
// the hook thought the board was gone: no Undo was ever offered and "Saving…"
// never cleared (seen on the dev board, 2026-10-08).
describe('UnifiedBoard under StrictMode', () => {
  it('a tap offers Undo and clears Saving when the board was double-mounted', async () => {
    const fetchOrders = vi.fn(() => Promise.resolve());
    render(
      <StrictMode>
        <UnifiedBoard restaurantId="r1" settings={S} fetchOrders={fetchOrders} updateStatus={vi.fn()} labels={{}}
          orders={[order('o1', [line('Dosa'), line('Chai')])]} />
      </StrictMode>,
    );
    fireEvent.click(screen.getByRole('button', { name: /Dosa/ }));
    expect(await screen.findByRole('button', { name: /undo/i })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText(/saving/i)).toBeNull());
    expect(fetchOrders).toHaveBeenCalled();
  });
});

describe('UnifiedBoard', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => vi.useRealTimers());

  it('tapping anywhere on an item row marks that line done', async () => {
    renderBoard({ orders: [order('o1', [line('Dosa'), line('Chai')])] });
    fireEvent.click(screen.getByRole('button', { name: /Dosa/ }));
    await waitFor(() => expect(kdsDone).toHaveBeenCalledWith('r1', 'o1', { itemIndexes: [0], station: null }));
  });

  it('All done sends all', async () => {
    renderBoard({ orders: [order('o1', [line('Dosa')])] });
    fireEvent.click(screen.getByRole('button', { name: /all done/i }));
    await waitFor(() => expect(kdsDone).toHaveBeenCalledWith('r1', 'o1', { itemIndexes: 'all', station: null }));
  });

  it('a refused tap shows the error on that card', async () => {
    kdsDone.mockRejectedValueOnce({ response: { data: { error: 'This order has already left the kitchen' } } });
    renderBoard({ orders: [order('o1', [line('Dosa')])] });
    fireEvent.click(screen.getByRole('button', { name: /Dosa/ }));
    const card = await screen.findByTestId('kds-card-o1');
    await waitFor(() => expect(card).toHaveTextContent('already left the kitchen'));
  });

  it('Undo is offered for 10 seconds after a tap and calls undo', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderBoard({ orders: [order('o1', [line('Dosa'), line('Chai')])] });
    fireEvent.click(screen.getByRole('button', { name: /Dosa/ }));
    const undo = await screen.findByRole('button', { name: /undo/i });
    fireEvent.click(undo);
    await waitFor(() => expect(kdsUndo).toHaveBeenCalledWith('r1', 'o1', [0]));
  });

  it('Undo disappears after 10 seconds', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderBoard({ orders: [order('o1', [line('Dosa'), line('Chai')])] });
    fireEvent.click(screen.getByRole('button', { name: /Dosa/ }));
    await screen.findByRole('button', { name: /undo/i });
    await act(async () => { vi.advanceTimersByTime(10500); });
    expect(screen.queryByRole('button', { name: /undo/i })).toBeNull();
  });

  it('ready orders sit in the Ready strip; Served only with serveStep', () => {
    const ready = order('o9', [line('Dosa', { preparedQty: 1 })], { status: 'ready', readyAt: new Date().toISOString() });
    const { rerender } = renderBoard({ orders: [ready] });
    expect(screen.getByTestId('kds-ready-strip')).toHaveTextContent('#9');
    expect(screen.queryByRole('button', { name: /served/i })).toBeNull();
    rerender(<UnifiedBoard restaurantId="r1" settings={{ ...S, serveStep: true }} fetchOrders={vi.fn()} updateStatus={vi.fn()} labels={{}} orders={[ready]} />);
    expect(screen.getByRole('button', { name: /served/i })).toBeInTheDocument();
  });

  it('batch strip ticks each order\'s own line in one request', async () => {
    renderBoard({ settings: { ...S, batchSameItems: true }, orders: [order('o1', [line('Chai')]), order('o2', [line('Chai')])] });
    fireEvent.click(screen.getByRole('button', { name: /make together.*chai/i }));
    await waitFor(() => expect(kdsDoneMany).toHaveBeenCalledWith('r1', [{ orderId: 'o1', itemIndex: 0 }, { orderId: 'o2', itemIndex: 0 }], null));
  });

  it('read-only (offline hub) taps call onReadOnlyTap and never the API', () => {
    const onReadOnlyTap = vi.fn();
    renderBoard({ orders: [order('o1', [line('Dosa')])], readOnly: true, onReadOnlyTap });
    fireEvent.click(screen.getByRole('button', { name: /Dosa/ }));
    expect(onReadOnlyTap).toHaveBeenCalled();
    expect(kdsDone).not.toHaveBeenCalled();
  });

  it('every control is at least 56px tall (pointer / remote friendly)', () => {
    renderBoard({ orders: [order('o1', [line('Dosa')])] });
    for (const b of screen.getAllByRole('button')) expect(b.className).toMatch(/min-h-\[56px\]/);
  });

  // ---------------------------------------------------------- fix round 1
  //
  // These three simulate the real round trip (tap → server → refetch) that
  // the component-level tests above skip: `fetchOrders` here actually
  // re-renders the board with the post-tap order shape, the way KitchenDisplay's
  // real `fetchOrders` would after the order moved to `ready`. Without that,
  // `orders` stays the static prop handed to `renderBoard` and the card never
  // leaves the grid for the Ready strip.
  const renderRoundTrip = (initialOrders, nextOrders, extraProps = {}) => {
    let rerender;
    const fetchOrders = vi.fn(() => {
      rerender(<UnifiedBoard restaurantId="r1" settings={S} fetchOrders={fetchOrders} updateStatus={vi.fn()} labels={{}} orders={nextOrders} {...extraProps} />);
      return Promise.resolve();
    });
    ({ rerender } = render(
      <UnifiedBoard restaurantId="r1" settings={S} fetchOrders={fetchOrders} updateStatus={vi.fn()} labels={{}} orders={initialOrders} {...extraProps} />
    ));
    return { fetchOrders };
  };

  it('Undo in the Ready strip: a tap that makes the order ready offers Undo there, and clicking it calls undo', async () => {
    kdsDone.mockResolvedValueOnce({ _id: 'o1', status: 'ready', kdsTouched: [0] });
    const initial = [order('o1', [line('Dosa')])];
    const becameReady = [order('o1', [line('Dosa', { preparedQty: 1 })], { status: 'ready', readyAt: new Date().toISOString() })];
    renderRoundTrip(initial, becameReady);
    fireEvent.click(screen.getByRole('button', { name: /Dosa/ }));
    const strip = await screen.findByTestId('kds-ready-strip');
    const undo = await within(strip).findByRole('button', { name: /undo/i });
    fireEvent.click(undo);
    await waitFor(() => expect(kdsUndo).toHaveBeenCalledWith('r1', 'o1', [0]));
  });

  it('a failed undo shows its error in the Ready strip, not a page banner', async () => {
    kdsDone.mockResolvedValueOnce({ _id: 'o1', status: 'ready', kdsTouched: [0] });
    kdsUndo.mockRejectedValueOnce({ response: { data: { error: 'This order was just changed on another screen' } } });
    const initial = [order('o1', [line('Dosa')])];
    const becameReady = [order('o1', [line('Dosa', { preparedQty: 1 })], { status: 'ready', readyAt: new Date().toISOString() })];
    renderRoundTrip(initial, becameReady);
    fireEvent.click(screen.getByRole('button', { name: /Dosa/ }));
    const strip = await screen.findByTestId('kds-ready-strip');
    const undo = await within(strip).findByRole('button', { name: /undo/i });
    fireEvent.click(undo);
    await waitFor(() => expect(strip).toHaveTextContent('just changed on another screen'));
  });

  it('a Served failure shows on that order in the Ready strip, not the banner', async () => {
    kdsServe.mockRejectedValueOnce({ response: { data: { error: 'Order was already updated by another user' } } });
    const ready = order('o9', [line('Dosa', { preparedQty: 1 })], { status: 'ready', readyAt: new Date().toISOString() });
    renderBoard({ settings: { ...S, serveStep: true }, orders: [ready] });
    fireEvent.click(screen.getByRole('button', { name: /served/i }));
    const strip = await screen.findByTestId('kds-ready-strip');
    await waitFor(() => expect(strip).toHaveTextContent('already updated by another user'));
    expect(screen.queryByRole('alert')).not.toBeNull();
  });

  it('no Undo is offered for a swiggy order that became ready — the server would only refuse it', async () => {
    kdsDone.mockResolvedValueOnce({ _id: 'o1', status: 'ready', source: 'swiggy', kdsTouched: [0] });
    const initial = [order('o1', [line('Dosa')], { source: 'swiggy' })];
    const becameReady = [order('o1', [line('Dosa', { preparedQty: 1 })], { status: 'ready', readyAt: new Date().toISOString(), source: 'swiggy' })];
    renderRoundTrip(initial, becameReady);
    fireEvent.click(screen.getByRole('button', { name: /Dosa/ }));
    await screen.findByTestId('kds-ready-strip');
    expect(screen.queryByRole('button', { name: /undo/i })).toBeNull();
  });

  it('a tap in flight when the board unmounts never updates state or starts an Undo timer afterward', async () => {
    let resolveDone;
    kdsDone.mockImplementationOnce(() => new Promise((resolve) => { resolveDone = resolve; }));
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { unmount } = renderBoard({ orders: [order('o1', [line('Dosa')])] });
    fireEvent.click(screen.getByRole('button', { name: /Dosa/ }));
    unmount();
    resolveDone({ _id: 'o1', status: 'ready', kdsTouched: [0] });
    await act(async () => { await Promise.resolve(); });
    const unmountedWarning = consoleError.mock.calls.some((c) => /unmounted component/i.test(String(c[0])));
    expect(unmountedWarning).toBe(false);
    consoleError.mockRestore();
  });

  // ------------------------------------------------------ final fix wave

  it('the Ready strip clears itself after readyClearMinutes with no refetch', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const fetchOrders = vi.fn();
    const ready = order('o9', [line('Dosa', { preparedQty: 1 })], { status: 'ready', readyAt: new Date().toISOString() });
    renderBoard({ orders: [ready], fetchOrders });
    expect(screen.getByTestId('kds-ready-strip')).toHaveTextContent('#9');
    await act(async () => { vi.advanceTimersByTime(3 * 60000 + 30000); });
    expect(screen.getByTestId('kds-ready-strip')).not.toHaveTextContent('#9');
    expect(screen.getByTestId('kds-ready-strip')).toHaveTextContent('No orders ready');
    expect(fetchOrders).not.toHaveBeenCalled();
  });

  it('a card whose last un-ticked line was voided still offers All done', async () => {
    const o1 = order('o1', [line('Dosa', { preparedQty: 1 }), line('Vada', { billAdjustment: { voided: true } })], { status: 'preparing' });
    renderBoard({ orders: [o1] });
    fireEvent.click(screen.getByRole('button', { name: /all done/i }));
    await waitFor(() => expect(kdsDone).toHaveBeenCalledWith('r1', 'o1', { itemIndexes: 'all', station: null }));
  });

  it('the Ready strip is always there, with a placeholder when empty', () => {
    renderBoard({ orders: [order('o1', [line('Dosa')])] });
    const strip = screen.getByTestId('kds-ready-strip');
    expect(strip).toHaveTextContent('No orders ready');
    expect(strip.querySelector('[data-testid="kds-ready-row"]').className).toMatch(/overflow-x-auto/);
    expect(strip.querySelector('[data-testid="kds-ready-row"]').className).not.toMatch(/flex-wrap/);
  });

  it('the Make-together strip is always there when batchSameItems is on, with a placeholder; absent when off', () => {
    const { unmount } = renderBoard({ settings: { ...S, batchSameItems: true }, orders: [order('o1', [line('Dosa')])] });
    expect(screen.getByTestId('kds-batch-strip')).toHaveTextContent('Nothing to make together');
    unmount();
    renderBoard({ orders: [order('o1', [line('Dosa')])] });
    expect(screen.queryByTestId('kds-batch-strip')).toBeNull();
  });

  it('Served is not offered on a delivery order (dispatch owns it)', () => {
    const del = order('o8', [line('Dosa', { preparedQty: 1 })], { status: 'ready', readyAt: new Date().toISOString(), orderType: 'delivery' });
    const counter = order('o9', [line('Dosa', { preparedQty: 1 })], { status: 'ready', readyAt: new Date().toISOString() });
    renderBoard({ settings: { ...S, serveStep: true }, orders: [del, counter] });
    expect(screen.getAllByRole('button', { name: /served/i })).toHaveLength(1);
  });

  it('Served sends no version (Order has none)', async () => {
    const ready = order('o9', [line('Dosa', { preparedQty: 1 })], { status: 'ready', readyAt: new Date().toISOString(), version: 7 });
    renderBoard({ settings: { ...S, serveStep: true }, orders: [ready] });
    fireEvent.click(screen.getByRole('button', { name: /served/i }));
    await waitFor(() => expect(kdsServe).toHaveBeenCalledWith('r1', 'o9'));
  });
});

// Benne Podi Ahmedabad, 2026-10-08: tap requests sat in flight for minutes and the
// whole card ignored every other tap while showing "Saving…" — staff saw rows
// light up and do nothing. A slow tap now locks only its own row, gives up after
// KDS_TAP_TIMEOUT_MS with a message on the card, and never freezes the rest.
describe('UnifiedBoard on a slow network', () => {
  beforeEach(() => vi.clearAllMocks());

  it('while one row is saving, the other rows of the same card still send', async () => {
    let release;
    kdsDone.mockImplementationOnce(() => new Promise((r) => { release = r; }));
    renderBoard({ orders: [order('o1', [line('Dosa'), line('Chai'), line('Vada')])] });
    fireEvent.click(screen.getByRole('button', { name: /Dosa/ }));
    await waitFor(() => expect(kdsDone).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole('button', { name: /Chai/ }));
    await waitFor(() => expect(kdsDone).toHaveBeenCalledTimes(2));
    expect(kdsDone).toHaveBeenLastCalledWith('r1', 'o1', { itemIndexes: [1], station: null });
    // the row in flight ignores a second tap on itself
    fireEvent.click(screen.getByRole('button', { name: /Dosa/ }));
    expect(kdsDone).toHaveBeenCalledTimes(2);
    expect(within(screen.getByTestId('kds-card-o1')).getByText(/saving/i)).toBeInTheDocument();
    release({ _id: 'o1', status: 'preparing', kdsTouched: [0] });
  });

  it('a single row saving does not turn All done into Saving', async () => {
    kdsDone.mockImplementationOnce(() => new Promise(() => {}));
    renderBoard({ orders: [order('o1', [line('Dosa'), line('Chai')])] });
    fireEvent.click(screen.getByRole('button', { name: /Dosa/ }));
    await waitFor(() => expect(kdsDone).toHaveBeenCalledTimes(1));
    expect(screen.getByRole('button', { name: /all done/i })).not.toHaveAttribute('aria-disabled');
  });

  it('a tap that times out says so on the card and the row can be tapped again', async () => {
    kdsDone.mockRejectedValueOnce(Object.assign(new Error('timeout of 10000ms exceeded'), { code: 'ECONNABORTED' }));
    renderBoard({ orders: [order('o1', [line('Dosa'), line('Chai')])] });
    fireEvent.click(screen.getByRole('button', { name: /Dosa/ }));
    const card = await screen.findByTestId('kds-card-o1');
    await waitFor(() => expect(card).toHaveTextContent(/didn.t reach the kitchen server/i));
    fireEvent.click(screen.getByRole('button', { name: /Dosa/ }));
    await waitFor(() => expect(kdsDone).toHaveBeenCalledTimes(2));
  });

  it('a slow board refresh after a tap does not keep the row locked', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const fetchOrders = vi.fn(() => new Promise(() => {})); // refresh never answers
    render(<UnifiedBoard restaurantId="r1" settings={S} fetchOrders={fetchOrders} updateStatus={vi.fn()} labels={{}}
      orders={[order('o1', [line('Dosa'), line('Chai')])]} />);
    fireEvent.click(screen.getByRole('button', { name: /Dosa/ }));
    await waitFor(() => expect(fetchOrders).toHaveBeenCalled());
    await act(async () => { vi.advanceTimersByTime(9000); });
    expect(within(screen.getByTestId('kds-card-o1')).queryByText(/saving/i)).toBeNull();
    vi.useRealTimers();
  });
});
