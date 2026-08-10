// Reproduction: what the Orders page does across an offline → online cycle.
//
// Offline, axiosInstance's request interceptor rejects a non-cacheable GET with
// ERR_OFFLINE (it is not in offlineCache READ_PATTERNS), so these tests reject the
// same way the real interceptor would. Mocking style follows ordersRowActions.test.jsx.
import { render, screen, waitFor, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('qrcode.react', () => ({ QRCodeSVG: (p) => <svg data-testid="upi-qr" {...p} /> }));

const { getMock, idbAllMock, idbGetMock } = vi.hoisted(() => ({
  getMock: vi.fn(), idbAllMock: vi.fn(), idbGetMock: vi.fn(),
}));
vi.mock('../../../api/axiosInstance.js', () => ({
  default: { get: getMock, post: vi.fn(() => Promise.resolve({ data: {} })), patch: vi.fn(() => Promise.resolve({ data: {} })) },
  isNetworkError: (e) => !!e && !e.response && e.code !== 'ERR_OFFLINE',
}));
vi.mock('../../../services/offlineDb.js', () => ({
  idbAll: (...a) => idbAllMock(...a), idbGet: (...a) => idbGetMock(...a), idbSet: vi.fn(), idbDel: vi.fn(),
}));
vi.mock('../../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ user: { restaurantId: 'r1', role: 'owner' } }),
}));
vi.mock('../../../context/RestaurantContext.jsx', () => ({
  useRestaurant: () => ({ _id: 'r1', segment: 'cafe', settings: { printerType: 'none' }, plan: { tier: 'growth', isActive: true, features: [] }, flags: {}, integrations: {} }),
}));
vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom');
  return { ...actual, useSearchParams: () => [new URLSearchParams(), vi.fn()] };
});
vi.mock('../../../hooks/useSocket.js', () => ({ useSocket: () => null }));
vi.mock('../../../hooks/useAggregatorRing.js', () => ({ default: () => ({ pendingOrder: null, secondsRemaining: 0, dismiss: vi.fn() }) }));
vi.mock('../../../services/printDispatcher.js', () => ({ dispatchPrint: vi.fn(() => Promise.resolve()) }));
vi.mock('../../../components/owner/KotReprintMenu.jsx', () => ({ default: () => null }));
vi.mock('./OrderDetailDrawer.jsx', () => ({ default: () => null }));
vi.mock('../../../hooks/usePullToRefresh.js', () => ({ default: () => ({ state: 'idle', distance: 0 }) }));

import OrdersPage from '../OrdersPage.jsx';

const offlineError = () => Object.assign(new Error('offline'), { code: 'ERR_OFFLINE', request: {} });

// One order punched offline, sitting in the outbox under this device's own reference.
// It claims no order or token number — the server assigns those when it replays.
const QUEUED_OP = {
  clientOpId: 'op-1',
  opType: 'create_order',
  ref: 'A-3',
  clientTs: new Date().toISOString(),
  payload: { orderType: 'counter', isTakeaway: true, items: [{ menuItemId: 'm1', quantity: 2, price: 60 }] },
};

beforeEach(() => {
  vi.clearAllMocks();
  idbAllMock.mockResolvedValue([]);
  // The cached menu the overlay resolves item names from.
  idbGetMock.mockImplementation((store, key) =>
    Promise.resolve(store === 'cache' && String(key).includes('/menu/order-items')
      ? { data: [{ _id: 'm1', name: 'Masala Chai' }] }
      : null));
});

describe('OrdersPage while offline', () => {
  beforeEach(() => { getMock.mockImplementation(() => Promise.reject(offlineError())); });

  it('does not tell the user the load failed when it is simply offline', async () => {
    render(<OrdersPage />);
    await waitFor(() => expect(getMock).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByText(/failed to load orders/i)).toBeNull());
  });

  it('still reports a real failure', async () => {
    getMock.mockImplementation(() => Promise.reject(Object.assign(new Error('boom'), { response: { status: 500 } })));
    render(<OrdersPage />);
    await waitFor(() => expect(screen.getByText(/failed to load orders/i)).toBeInTheDocument());
  });

  it('shows an order punched offline under its device reference', async () => {
    idbAllMock.mockResolvedValue([QUEUED_OP]);
    render(<OrdersPage />);
    // Not yet replayed, so it has no server number at all — A-3 is what the customer's
    // slip and the offline kitchen ticket both say.
    await waitFor(() => expect(screen.getAllByText('A-3').length).toBeGreaterThan(0));
  });

  it('names the items from the cached menu (the punch payload carries only ids)', async () => {
    idbAllMock.mockResolvedValue([QUEUED_OP]);
    render(<OrdersPage />);
    await waitFor(() => expect(screen.getAllByText(/Masala Chai/).length).toBeGreaterThan(0));
  });

  it('marks the row as not yet synced, so it is not read as a confirmed order', async () => {
    idbAllMock.mockResolvedValue([QUEUED_OP]);
    render(<OrdersPage />);
    await waitFor(() => expect(screen.getAllByText(/not synced/i).length).toBeGreaterThan(0));
  });

  it('does not show an op we have given up on', async () => {
    idbAllMock.mockResolvedValue([{ ...QUEUED_OP, deadLettered: true }]);
    render(<OrdersPage />);
    await waitFor(() => expect(getMock).toHaveBeenCalled());
    expect(screen.queryByText('A-3')).toBeNull();
  });

  it('keeps queued rows out of a filtered query, which asks what the server holds', async () => {
    idbAllMock.mockResolvedValue([QUEUED_OP]);
    render(<OrdersPage />);
    await waitFor(() => expect(screen.getAllByText('A-3').length).toBeGreaterThan(0));
    await act(async () => {
      // "Cancelled" — a queued, just-punched order is not an answer to that question.
      screen.getByRole('button', { name: /cancelled/i }).click();
    });
    await waitFor(() => expect(screen.queryByText('A-3')).toBeNull());
  });
});

describe('OrdersPage when a queued order has already synced', () => {
  // The replay emits order:new, which refetches the list while the outbox is still
  // being drained — so for a moment the same order exists in both places. Without a
  // dedupe the counter sees it twice, under two different totals.
  it('shows one row, not two, and prefers the server copy', async () => {
    idbAllMock.mockResolvedValue([QUEUED_OP]);
    const synced = {
      _id: 'real1', orderNumber: 'ORD-0501', tokenNumber: 42, status: 'received',
      orderType: 'counter', isTakeaway: true, items: [{ name: 'Masala Chai', quantity: 2, price: 60 }],
      total: 132, createdAt: QUEUED_OP.clientTs, offline: { clientOpId: 'op-1', ref: 'A-3' },
      payment: { status: 'unpaid' },
    };
    getMock.mockImplementation((url) => {
      if (String(url).includes('/orders/summary')) return Promise.resolve({ data: {} });
      if (String(url).includes('/riders')) return Promise.resolve({ data: [] });
      return Promise.resolve({ data: { orders: [synced], total: 1 } });
    });
    render(<OrdersPage />);
    await waitFor(() => expect(screen.getAllByText('#42').length).toBeGreaterThan(0));
    // One row per rendered view (table + mobile card), never doubled within a view.
    const notSynced = screen.queryAllByText(/not synced/i);
    expect(notSynced).toHaveLength(0);
  });
});

describe('OrdersPage when the outbox drains', () => {
  it('re-fetches so the queued order is replaced by the real one', async () => {
    getMock.mockImplementation((url) => {
      if (String(url).includes('/orders/summary')) return Promise.resolve({ data: {} });
      if (String(url).includes('/riders')) return Promise.resolve({ data: [] });
      return Promise.resolve({ data: { orders: [], total: 0 } });
    });
    render(<OrdersPage />);
    await waitFor(() => expect(getMock).toHaveBeenCalled());
    const before = getMock.mock.calls.filter((c) => /\/orders(\?|$)/.test(String(c[0]))).length;

    await act(async () => {
      window.dispatchEvent(new CustomEvent('rb-offline-synced', { detail: { idMap: {}, results: [] } }));
    });

    await waitFor(() => {
      const after = getMock.mock.calls.filter((c) => /\/orders(\?|$)/.test(String(c[0]))).length;
      expect(after).toBeGreaterThan(before);
    });
  });
});
