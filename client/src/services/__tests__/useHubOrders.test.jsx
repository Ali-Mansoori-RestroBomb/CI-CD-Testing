// client/src/services/__tests__/useHubOrders.test.jsx
//
// The hook half of Critical #3. `mergeOps` can only resolve a dish name if something
// hands it a menu, and `useHubOrders` — the only caller on the KDS — was not fetching
// one. A separate file from hubOrders.test.js because this one needs axios and the hub
// marker stubbed for the whole module, which those pure-function tests must not have.
import { renderHook, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../api/axiosInstance.js', () => ({ default: { get: vi.fn() } }));
vi.mock('../hubOrigin.js', () => ({ isHubOrigin: () => true }));

import axios from '../../api/axiosInstance.js';
import { useHubOrders } from '../hubOrders.js';

const MENU = [
  { _id: 'm-dosa', name: 'Masala Dosa', price: 120 },
  { _id: 'm-coffee', name: 'Filter Coffee', price: 60 },
];

// Exactly what the till puts on the wire: no `name` on any line.
const OPS = [{
  clientOpId: 'p1', seq: 1, opType: 'create_order', ref: 'A-1', deviceId: 'd1',
  clientTs: '2026-09-03T10:00:00.000Z',
  payload: { items: [{ menuItemId: 'm-dosa', quantity: 2, price: 120 }, { menuItemId: 'm-coffee', quantity: 1, price: 60 }] },
}];

/** Answer each URL the hook asks for; anything unexpected rejects loudly. */
function route({ menu = MENU, ops = OPS } = {}) {
  axios.get.mockImplementation((url) => {
    if (String(url).includes('/hub/ops')) return Promise.resolve({ data: { ops } });
    if (String(url).includes('/menu/order-items')) return Promise.resolve({ data: menu });
    return Promise.reject(new Error(`unexpected request: ${url}`));
  });
}

beforeEach(() => { axios.get.mockReset(); });

describe('useHubOrders — the board shows what the kitchen has to cook', () => {
  it('fetches the menu so the ops it folds can be given dish names', async () => {
    route();
    const { result } = renderHook(() => useHubOrders(null));
    await waitFor(() => expect(result.current.orders).toHaveLength(1));
    expect(result.current.orders[0].items.map((i) => i.name)).toEqual(['Masala Dosa', 'Filter Coffee']);
  });

  it('asks for the menu ONCE however many times the board catches up', async () => {
    // A live order:new re-triggers the catch-up fetch. Re-downloading the menu on every
    // ticket would put megabytes a minute through a counter tablet mid-service.
    route();
    const { result } = renderHook(() => useHubOrders(null));
    await waitFor(() => expect(result.current.orders).toHaveLength(1));
    await result.current.fetchOrders();
    await result.current.fetchOrders();
    const menuCalls = axios.get.mock.calls.filter(([u]) => String(u).includes('/menu/order-items'));
    expect(menuCalls).toHaveLength(1);
  });

  it('a menu that fails to load still leaves a usable board rather than no board', async () => {
    axios.get.mockImplementation((url) => (String(url).includes('/hub/ops')
      ? Promise.resolve({ data: { ops: OPS } })
      : Promise.reject(new Error('menu unavailable'))));
    const { result } = renderHook(() => useHubOrders(null));
    await waitFor(() => expect(result.current.orders).toHaveLength(1));
    expect(result.current.orders[0].items[0].name).toBe('Item');
    expect(result.current.error).toBe('');
  });

  it('an offline "Skip KOT" punch never reaches the board (#313)', async () => {
    // The op payload IS the punch body, so the till's skipKot rides along. The cloud
    // board filters on Order.kotSkipped; the hub board must apply the same rule.
    route({
      ops: [
        OPS[0],
        { ...OPS[0], clientOpId: 'p2', seq: 2, ref: 'A-2', payload: { ...OPS[0].payload, skipKot: true } },
      ],
    });
    const { result } = renderHook(() => useHubOrders(null));
    await waitFor(() => expect(axios.get.mock.calls.some(([u]) => String(u).includes('/hub/ops'))).toBe(true));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.orders.map((o) => o.offline.ref)).toEqual(['A-1']);
  });
});
