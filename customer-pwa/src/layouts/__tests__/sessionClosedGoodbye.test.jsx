// Table-bill-states Task 9: after staff settle a table, a reload on the customer's phone
// must say goodbye - never re-occupy the table.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, act, fireEvent } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';

const { getMock, postMock } = vi.hoisted(() => ({ getMock: vi.fn(), postMock: vi.fn() }));

vi.mock('axios', () => ({
  default: {
    create: () => ({
      get: getMock,
      post: postMock,
      interceptors: { request: { use: vi.fn() }, response: { use: vi.fn() } },
    }),
    interceptors: { request: { use: vi.fn() }, response: { use: vi.fn() } },
  },
}));
vi.mock('../../orderSocket.js', () => ({
  subscribeOrderStatus: vi.fn(() => () => {}),
  subscribeTableSession: vi.fn(() => () => {}),
  subscribeGroupCart: vi.fn(() => () => {}),
  subscribeTableOrderReady: vi.fn(() => () => {}),
  subscribeMenuAvailability: vi.fn(() => () => {}),
  subscribeWaitlistEntry: vi.fn(() => () => {}),
}));

import { subscribeTableSession } from '../../orderSocket.js';
import CustomerSessionLayout from '../CustomerSessionLayout.jsx';
import { useCustomerSession } from '../../context/CustomerSessionContext.jsx';

const MENU = {
  items: [{ _id: 'i1', name: 'Masala Chai', isAvailable: true, price: 20, category: 'Chai' }],
  categories: [], restaurantName: '9 Teas', segment: 'cafe', settings: {},
};
const startCalls = () => postMock.mock.calls.filter(([u]) => u.includes('/public/tables/start-session'));
const keysWith = (needle) => Object.keys(localStorage).filter((k) => k.includes(needle));

beforeEach(() => {
  localStorage.clear();
  getMock.mockReset();
  postMock.mockReset();
  getMock.mockImplementation((url) => {
    if (url.includes('/public/tables/resolve')) {
      return Promise.resolve({ data: { restaurantId: 'R1', restaurantName: '9 Teas', tableId: 'T8', tableNumber: 8, isAc: true } });
    }
    if (/\/menu$/.test(url)) return Promise.resolve({ data: MENU });
    if (url.includes('/bestsellers')) return Promise.resolve({ data: { bestsellers: [] } });
    return Promise.resolve({ data: {} });
  });
  // The settled session answers closed; a request that names no session opens a new one.
  postMock.mockImplementation((url, body) => {
    if (url.includes('/public/tables/start-session')) {
      if (body?.sessionId || body?.ownerToken) {
        return Promise.resolve({ data: { started: false, closed: true, sessionId: 'S-OLD', tableId: 'T8', restaurantId: 'R1' } });
      }
      return Promise.resolve({ data: { started: true, sessionId: 'S-NEW', ownerToken: 'OT-NEW' } });
    }
    return Promise.resolve({ data: {} });
  });
});

function MenuStub() {
  const ctx = useCustomerSession();
  return <ul>{(ctx?.menu?.items || []).map((i) => <li key={i._id}>{i.name}</li>)}</ul>;
}

function renderDineIn() {
  return render(
    <MemoryRouter initialEntries={['/r/R1/t/TOK8']}>
      <Routes>
        <Route path="/r/:restaurantId/t/:tableToken/*" element={<CustomerSessionLayout />}>
          <Route path="menu" element={<MenuStub />} />
        </Route>
      </Routes>
    </MemoryRouter>
  );
}

describe('a settled session', () => {
  beforeEach(() => {
    localStorage.setItem('tableos_table_session_id_R1_TOK8', 'S-OLD');
    localStorage.setItem('tableos_owner_token_R1_TOK8', 'OT-OLD');
  });

  it('sends the stored session id in the start-session body', async () => {
    await act(async () => { renderDineIn(); });
    await screen.findByText(/goodbye/i, {}, { timeout: 5000 });
    expect(startCalls()[0][1]).toMatchObject({ token: 'TOK8', sessionId: 'S-OLD', ownerToken: 'OT-OLD' });
  });

  it('renders the goodbye view when start-session answers closed: true', async () => {
    await act(async () => { renderDineIn(); });
    expect(await screen.findByText(/goodbye/i, {}, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /start a new order/i })).toBeInTheDocument();
    expect(screen.queryByText('Masala Chai')).not.toBeInTheDocument();
  });

  it('stores no session id or owner token for a closed response', async () => {
    // A phone that held no ownerToken, only a session id, and a stale id that is
    // about to be refused: nothing new may be written, and nothing is re-saved.
    localStorage.clear();
    localStorage.setItem('tableos_table_session_id_R1_TOK8', 'S-OLD');
    await act(async () => { renderDineIn(); });
    await screen.findByText(/goodbye/i, {}, { timeout: 5000 });
    expect(localStorage.getItem('tableos_table_session_id_R1_TOK8')).toBe('S-OLD');
    expect(keysWith('owner_token')).toEqual([]);
    expect(Object.values(localStorage)).not.toContain('S-NEW');
  });

  it('"Start a new order" clears stored session data and opens a session', async () => {
    localStorage.setItem('tableos_session_R1_TOK8', JSON.stringify({ orders: [{ orderId: 'O-OLD', orderNumber: 'ORD-1' }] }));
    localStorage.setItem('tableos_who_dining_done_R1_TOK8', '1');
    await act(async () => { renderDineIn(); });
    const btn = await screen.findByRole('button', { name: /start a new order/i }, { timeout: 5000 });
    await act(async () => { fireEvent.click(btn); });
    expect(await screen.findByText('Masala Chai', {}, { timeout: 5000 })).toBeInTheDocument();
    const last = startCalls().at(-1)[1];
    expect(last).toEqual({ token: 'TOK8' });
    expect(localStorage.getItem('tableos_table_session_id_R1_TOK8')).toBe('S-NEW');
    expect(localStorage.getItem('tableos_owner_token_R1_TOK8')).toBe('OT-NEW');
    // The settled meal's order list and who-dining flag must not carry into the new session.
    expect(localStorage.getItem('tableos_session_R1_TOK8')).toBeNull();
    expect(keysWith('who_dining')).toEqual([]);
  });
});

describe('the socket-driven goodbye', () => {
  it('keeps today\'s behaviour: no "Start a new order" button', async () => {
    postMock.mockImplementation(() => Promise.resolve({ data: { started: true, sessionId: 'S1' } }));
    await act(async () => { renderDineIn(); });
    await screen.findByText('Masala Chai', {}, { timeout: 5000 });
    const onClosed = subscribeTableSession.mock.calls.at(-1)[2];
    await act(async () => { onClosed({ restaurantName: '9 Teas' }); });
    expect(await screen.findByText(/goodbye/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /scan again to order/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /start a new order/i })).not.toBeInTheDocument();
  });
});
