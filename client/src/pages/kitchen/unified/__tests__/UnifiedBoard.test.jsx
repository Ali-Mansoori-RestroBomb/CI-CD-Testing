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
const minH = (el) => Number((el.className.match(/min-h-\[(\d+)px\]/) || [])[1] || 0);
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

describe('UnifiedBoard: a tap responds without waiting for the list', () => {
  beforeEach(() => vi.clearAllMocks());
  const T0 = '2026-11-04T10:00:00.000Z';
  const T1 = '2026-11-04T10:00:05.000Z';
  const T2 = '2026-11-04T10:00:09.000Z';
  const rowOf = (name) => screen.getByRole('button', { name: new RegExp(name) });
  const twoLines = (extra = {}) => order('o1', [line('Dosa'), line('Chai')], { updatedAt: T0, ...extra });
  const tickedReply = () => ({ _id: 'o1', status: 'preparing', updatedAt: T1, items: [line('Dosa', { preparedQty: 1 }), line('Chai')], kdsTouched: [0] });

  it('the row looks done the moment it is tapped, before the server answers', async () => {
    let answer;
    kdsDone.mockImplementationOnce(() => new Promise((r) => { answer = r; }));
    renderBoard({ orders: [twoLines()] });
    fireEvent.click(rowOf('Dosa'));
    expect(rowOf('Dosa').className).toMatch(/line-through/);
    expect(rowOf('Chai').className).not.toMatch(/line-through/);
    await act(async () => { answer(tickedReply()); });
  });

  it('a list that never comes back does not hold the row: it frees on the server reply and stays done', async () => {
    kdsDone.mockResolvedValueOnce(tickedReply());
    const fetchOrders = vi.fn(() => new Promise(() => {})); // the reload never finishes
    renderBoard({ orders: [twoLines()], fetchOrders });
    fireEvent.click(rowOf('Dosa'));
    await waitFor(() => expect(screen.queryByText(/saving/i)).toBeNull());
    expect(fetchOrders).toHaveBeenCalled();
    expect(rowOf('Dosa')).toBeDisabled(); // done, from the reply alone
    expect(rowOf('Chai')).not.toBeDisabled();
  });

  it('a failed save puts the row back and says why on the card', async () => {
    kdsDone.mockRejectedValueOnce({ response: { data: { error: 'Kitchen says no' } } });
    renderBoard({ orders: [twoLines()] });
    fireEvent.click(rowOf('Dosa'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Kitchen says no');
    expect(rowOf('Dosa').className).not.toMatch(/line-through/);
    expect(rowOf('Dosa')).not.toBeDisabled();
  });

  it('a list fetched before the tap does not undo it', async () => {
    kdsDone.mockResolvedValueOnce(tickedReply());
    const { rerender } = renderBoard({ orders: [twoLines()] });
    fireEvent.click(rowOf('Dosa'));
    await waitFor(() => expect(rowOf('Dosa')).toBeDisabled());
    rerender(<UnifiedBoard restaurantId="r1" settings={S} fetchOrders={vi.fn()} updateStatus={vi.fn()} labels={{}} orders={[twoLines()]} />);
    expect(rowOf('Dosa')).toBeDisabled();
  });

  it('a newer list wins, so another screen undoing it shows here', async () => {
    kdsDone.mockResolvedValueOnce(tickedReply());
    const { rerender } = renderBoard({ orders: [twoLines()] });
    fireEvent.click(rowOf('Dosa'));
    await waitFor(() => expect(rowOf('Dosa')).toBeDisabled());
    rerender(<UnifiedBoard restaurantId="r1" settings={S} fetchOrders={vi.fn()} updateStatus={vi.fn()} labels={{}} orders={[twoLines({ updatedAt: T2 })]} />);
    await waitFor(() => expect(rowOf('Dosa')).not.toBeDisabled());
  });

  it('two replies arriving out of order: the older one does not untick a row', async () => {
    let first; let second;
    kdsDone.mockImplementationOnce(() => new Promise((r) => { first = r; }));
    kdsDone.mockImplementationOnce(() => new Promise((r) => { second = r; }));
    renderBoard({ orders: [twoLines()], fetchOrders: vi.fn(() => new Promise(() => {})) });
    fireEvent.click(rowOf('Dosa'));
    fireEvent.click(rowOf('Chai'));
    await act(async () => { second({ _id: 'o1', status: 'preparing', updatedAt: T2, items: [line('Dosa', { preparedQty: 1 }), line('Chai', { preparedQty: 1 })], kdsTouched: [1] }); });
    await act(async () => { first(tickedReply()); }); // T1, older, Chai not yet done in it
    await waitFor(() => expect(screen.queryByText(/saving/i)).toBeNull());
    expect(rowOf('Chai')).toBeDisabled();
    expect(rowOf('Dosa')).toBeDisabled();
  });

  it('All done takes the order off the grid on the reply, without the list', async () => {
    kdsDone.mockResolvedValueOnce({ _id: 'o1', status: 'ready', readyAt: new Date().toISOString(), updatedAt: T1, items: [line('Dosa', { preparedQty: 1 }), line('Chai', { preparedQty: 1 })], kdsTouched: [0, 1] });
    renderBoard({ orders: [twoLines({ status: 'preparing' })], fetchOrders: vi.fn(() => new Promise(() => {})) });
    fireEvent.click(screen.getByRole('button', { name: /all done/i }));
    await waitFor(() => expect(screen.queryByTestId('kds-card-o1')).toBeNull());
  });

  it('every board button shows a pressed look', () => {
    renderBoard({ orders: [order('o1', [line('Dosa')]), order('o2', [line('Chai')])] });
    for (const name of [/Dosa/, /all done/i]) {
      expect(screen.getAllByRole('button', { name })[0].className).toMatch(/active:/);
    }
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

  // 2026-10-09: compact ops-board sizing (approved): item rows 38 px, All done
  // 44 px, top row 48 px. Every control still declares a usable minimum height.
  it('every control declares a usable minimum height (>= 38px)', () => {
    renderBoard({ orders: [order('o1', [line('Dosa')])] });
    for (const b of screen.getAllByRole('button')) expect(minH(b)).toBeGreaterThanOrEqual(38);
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
    expect(screen.getByTestId('kds-ready-strip')).toHaveTextContent(/Ready:\s*none/);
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
    expect(strip).toHaveTextContent(/Ready:\s*none/);
    expect(strip.querySelector('[data-testid="kds-ready-row"]').className).toMatch(/overflow-x-auto/);
    expect(strip.querySelector('[data-testid="kds-ready-row"]').className).not.toMatch(/flex-wrap/);
  });

  it('the Make-together strip is always there when batchSameItems is on, with a placeholder; absent when off', () => {
    const { unmount } = renderBoard({ settings: { ...S, batchSameItems: true }, orders: [order('o1', [line('Dosa')])] });
    expect(screen.getByTestId('kds-batch-strip')).toHaveTextContent(/Make together:\s*none/);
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

// The board fits one screen and pages instead of scrolling (2026-10-09). jsdom
// has no layout, so these pass the grid region's size in (`boardSize`): 902×451
// is what a 960×540 TV leaves for the grid — 4 columns × 2 rows.
describe('UnifiedBoard pages', () => {
  beforeEach(() => vi.clearAllMocks());
  const TV = { width: 902, height: 451 };
  const many = (n, from = 1) => Array.from({ length: n }, (_, i) => order(`o${i + from}`, [line(`Dish${i + from}`)]));
  const cardIds = () => screen.queryAllByTestId(/^kds-card-/).map((el) => el.getAttribute('data-kds-card'));
  const paged = (props) => render(<UnifiedBoard restaurantId="r1" settings={S} fetchOrders={vi.fn()} updateStatus={vi.fn()} labels={{}} boardSize={TV} {...props} />);

  it('shows one page of the oldest orders, with a pager', () => {
    paged({ orders: many(11) });
    expect(cardIds()).toEqual(['o1', 'o2', 'o3', 'o4', 'o5', 'o6', 'o7', 'o8']);
    expect(screen.getByTestId('kds-pager')).toHaveTextContent('Page 1 of 2');
    expect(screen.getByTestId('kds-pager')).toHaveTextContent('11 orders');
    expect(screen.getByRole('button', { name: /prev/i })).toHaveAttribute('aria-disabled', 'true');
    for (const b of screen.getAllByRole('button')) expect(minH(b)).toBeGreaterThanOrEqual(38);
  });

  it('cards are placed in explicit grid cells, row-major', () => {
    paged({ orders: many(6) });
    const slot = (id) => screen.getByTestId(`kds-card-${id}`).parentElement;
    expect(slot('o1').style.gridColumn).toMatch(/^1/);
    expect(slot('o1').style.gridRow).toMatch(/^1/);
    expect(slot('o5').style.gridColumn).toMatch(/^1/);
    expect(slot('o5').style.gridRow).toMatch(/^2/);
  });

  it('Next and Prev move between pages', () => {
    paged({ orders: many(11) });
    fireEvent.click(screen.getByRole('button', { name: /next/i }));
    expect(cardIds()).toEqual(['o9', 'o10', 'o11']);
    expect(screen.getByTestId('kds-pager')).toHaveTextContent('Page 2 of 2');
    expect(screen.getByRole('button', { name: /next/i })).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(screen.getByRole('button', { name: /prev/i }));
    expect(cardIds()[0]).toBe('o1');
  });

  it('a new order never moves the page; it is announced as +N new on page K', () => {
    const { rerender } = paged({ orders: many(8) });
    rerender(<UnifiedBoard restaurantId="r1" settings={S} fetchOrders={vi.fn()} updateStatus={vi.fn()} labels={{}} boardSize={TV} orders={many(9)} />);
    expect(cardIds()[0]).toBe('o1');
    const badge = screen.getByRole('button', { name: /\+1 new · page 2/i });
    fireEvent.click(badge);
    expect(cardIds()).toEqual(['o9']);
    expect(screen.queryByRole('button', { name: /new ·/i })).toBeNull();
  });

  it('on page 2, a new order arriving keeps page 2', () => {
    const { rerender } = paged({ orders: many(11) });
    fireEvent.click(screen.getByRole('button', { name: /next/i }));
    rerender(<UnifiedBoard restaurantId="r1" settings={S} fetchOrders={vi.fn()} updateStatus={vi.fn()} labels={{}} boardSize={TV} orders={many(12)} />);
    expect(cardIds()).toEqual(['o9', 'o10', 'o11', 'o12']);
  });

  it('orders already on the board when it loads are not "new"', () => {
    paged({ orders: many(11) });
    expect(screen.queryByRole('button', { name: /new ·/i })).toBeNull();
  });

  it('when the current page empties out, the board goes to the last page', () => {
    const { rerender } = paged({ orders: many(11) });
    fireEvent.click(screen.getByRole('button', { name: /next/i }));
    rerender(<UnifiedBoard restaurantId="r1" settings={S} fetchOrders={vi.fn()} updateStatus={vi.fn()} labels={{}} boardSize={TV} orders={many(5)} />);
    expect(cardIds()).toEqual(['o1', 'o2', 'o3', 'o4', 'o5']);
    expect(screen.getByTestId('kds-pager')).toHaveTextContent('Page 1 of 1');
  });

  it('a very long ticket shows +N more; the overlay lists every row, taps work, Close and Escape close it', async () => {
    const big = order('o1', Array.from({ length: 12 }, (_, i) => line(`Item${i}`)));
    paged({ orders: [big] });
    expect(screen.queryByText('Item11')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /\+10 more/ }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Item11')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: /Item11/ }));
    await waitFor(() => expect(kdsDone).toHaveBeenCalledWith('r1', 'o1', { itemIndexes: [11], station: null }));
    fireEvent.click(within(dialog).getByRole('button', { name: /close/i }));
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /\+10 more/ }));
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('the overlay keeps D-pad focus when the ticked row turns disabled; Escape returns focus to the card', async () => {
    const lines = (doneIdx) => Array.from({ length: 12 }, (_, i) => line(`Item${i}`, i === doneIdx ? { preparedQty: 1 } : {}));
    const props = { restaurantId: 'r1', settings: S, fetchOrders: vi.fn(), updateStatus: vi.fn(), labels: {}, boardSize: TV, isScreen: true };
    const { rerender } = render(<UnifiedBoard {...props} orders={[order('o1', lines(-1))]} />);
    fireEvent.click(screen.getByRole('button', { name: /\+10 more/ }));
    const dialog = screen.getByRole('dialog');
    const row0 = within(dialog).getByRole('button', { name: /Item0/ });
    expect(document.activeElement).toBe(row0);
    // The tap lands: Item0 is done → native disabled, and the browser drops focus
    // to <body>. Board-side restoration must NOT pull it onto the card behind.
    row0.blur();
    rerender(<UnifiedBoard {...props} orders={[order('o1', lines(0))]} />);
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(document.activeElement.getAttribute('data-kds-nav')).toBe('o1:1');
    // Focus lost after the render: the next D-pad key brings it back inside.
    document.activeElement.blur();
    fireEvent.keyDown(document.body, { key: 'ArrowDown' });
    expect(dialog.contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement.getAttribute('data-kds-nav')).toBe('o1:more');
  });

  it('the overlay moves focus off a row that just went disabled (Chrome drops it with no blur event)', () => {
    const lines = (doneIdx) => Array.from({ length: 12 }, (_, i) => line(`Item${i}`, i === doneIdx ? { preparedQty: 1 } : {}));
    const props = { restaurantId: 'r1', settings: S, fetchOrders: vi.fn(), updateStatus: vi.fn(), labels: {}, boardSize: TV, isScreen: true };
    const { rerender } = render(<UnifiedBoard {...props} orders={[order('o1', lines(-1))]} />);
    fireEvent.click(screen.getByRole('button', { name: /\+10 more/ }));
    rerender(<UnifiedBoard {...props} orders={[order('o1', lines(0))]} />);
    expect(document.activeElement.getAttribute('data-kds-nav')).toBe('o1:1');
    expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true);
  });

  it('a card error is budgeted: the rows give way to "+N more" instead of being clipped', async () => {
    kdsDone.mockRejectedValueOnce({ response: { data: { error: 'Server said no' } } });
    paged({ orders: [order('o1', [line('A1'), line('A2'), line('A3')])] });
    expect(screen.queryByRole('button', { name: /more/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /A1/ }));
    const card = await screen.findByTestId('kds-card-o1');
    await waitFor(() => expect(card).toHaveTextContent('Server said no'));
    expect(within(card).getByRole('button', { name: /\+2 more/ })).toBeInTheDocument();
  });

  it('a note shows in full on its own line on the board', () => {
    const note = 'less spicy, no onion';
    paged({ orders: [order('o1', [line('Set Dose', { instructions: note }), line('Chai')])] });
    const card = screen.getByTestId('kds-card-o1');
    expect(within(card).getByText(note)).toBeInTheDocument();
    expect(within(card).queryByRole('button', { name: /more/ })).toBeNull();
  });

  it('one new-orders badge for all pages, naming the earliest', () => {
    const { rerender } = paged({ orders: many(8) });
    rerender(<UnifiedBoard restaurantId="r1" settings={S} fetchOrders={vi.fn()} updateStatus={vi.fn()} labels={{}} boardSize={TV} orders={many(20)} />);
    const badges = screen.getAllByRole('button', { name: /new/i });
    expect(badges).toHaveLength(1);
    expect(badges[0]).toHaveTextContent('+12 new · page 2');
  });

  it('a failed first fetch does not prime "seen": orders that arrive later are new', () => {
    const { rerender } = paged({ orders: [], error: 'Network Error' });
    rerender(<UnifiedBoard restaurantId="r1" settings={S} fetchOrders={vi.fn()} updateStatus={vi.fn()} labels={{}} boardSize={TV} orders={many(9)} />);
    // first successful render primes with what is there: nothing is "new"
    expect(screen.queryByRole('button', { name: /new/i })).toBeNull();
    rerender(<UnifiedBoard restaurantId="r1" settings={S} fetchOrders={vi.fn()} updateStatus={vi.fn()} labels={{}} boardSize={TV} orders={many(10)} />);
    expect(screen.getByRole('button', { name: /\+1 new · page 2/ })).toBeInTheDocument();
  });

  it('D-pad Right off the last column flips to the next page and focuses a card there', () => {
    paged({ orders: many(11) });
    // jsdom has no layout, so no card is ever "to the right": any card is at the edge.
    screen.getByRole('button', { name: /Dish4/ }).focus();
    fireEvent.keyDown(document.activeElement, { key: 'ArrowRight' });
    expect(cardIds()).toEqual(['o9', 'o10', 'o11']);
    expect(document.activeElement.getAttribute('data-kds-nav')).toBe('o9:0');
  });

  it('D-pad Left on page 1 does nothing (no page before it)', () => {
    paged({ orders: many(11) });
    screen.getByRole('button', { name: /Dish1/ }).focus();
    expect(fireEvent.keyDown(document.activeElement, { key: 'ArrowLeft' })).toBe(true);
    expect(cardIds()[0]).toBe('o1');
  });
});
