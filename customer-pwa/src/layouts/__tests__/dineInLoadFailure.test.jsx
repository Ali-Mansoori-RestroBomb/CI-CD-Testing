// 9 Teas 2026-10-22: "sometimes it scans and shows nothing — blank screen".
// The table resolved (so tableInfo was set), then a later step — starting the
// table session or loading the menu — failed. The error screen only rendered for
// `error && !tableInfo`, so the failure fell through to the normal layout with no
// menu: an empty page with nothing to tap.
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

import CustomerSessionLayout from '../CustomerSessionLayout.jsx';
import { useCustomerSession } from '../../context/CustomerSessionContext.jsx';

const MENU = {
  items: [{ _id: 'i1', name: 'Masala Chai', isAvailable: true, price: 20, category: 'Chai' }],
  categories: [], restaurantName: '9 Teas', segment: 'cafe', settings: {},
};
const networkError = () => Object.assign(new Error('Network Error'), { code: 'ERR_NETWORK' });
const menuCalls = () => getMock.mock.calls.filter(([u]) => /\/menu$/.test(u)).length;

let menuFailures;
beforeEach(() => {
  localStorage.clear();
  menuFailures = 0;
  getMock.mockReset();
  postMock.mockReset();
  getMock.mockImplementation((url) => {
    if (url.includes('/public/tables/resolve')) {
      return Promise.resolve({ data: { restaurantId: 'R1', restaurantName: '9 Teas', tableId: 'T8', tableNumber: 8, isAc: true } });
    }
    if (/\/menu$/.test(url)) {
      if (menuFailures > 0) { menuFailures -= 1; return Promise.reject(networkError()); }
      return Promise.resolve({ data: MENU });
    }
    if (url.includes('/bestsellers')) return Promise.resolve({ data: { bestsellers: [] } });
    return Promise.resolve({ data: {} });
  });
  postMock.mockImplementation((url) => {
    if (url.includes('/public/tables/start-session')) return Promise.resolve({ data: { started: true, sessionId: 'S1' } });
    return Promise.resolve({ data: {} });
  });
});

// Stand-in for the menu tab: lists what the layout loaded into the session context.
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

describe('dine-in scan — a failure after the table resolves', () => {
  it('loads the menu normally when nothing fails', async () => {
    await act(async () => { renderDineIn(); });
    expect(await screen.findByText('Masala Chai', {}, { timeout: 5000 })).toBeInTheDocument();
  });

  it('retries a dropped menu request once on its own and shows the menu', async () => {
    menuFailures = 1;
    await act(async () => { renderDineIn(); });
    expect(await screen.findByText('Masala Chai', {}, { timeout: 5000 })).toBeInTheDocument();
    expect(menuCalls()).toBe(2);
  });

  it('shows a "could not load" screen with Try again — never a blank page — when it keeps failing', async () => {
    menuFailures = 99;
    await act(async () => { renderDineIn(); });
    expect(await screen.findByText(/couldn.t load the menu/i, {}, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();
  });

  it('Try again loads the menu once the connection is back', async () => {
    menuFailures = 2;
    await act(async () => { renderDineIn(); });
    const retry = await screen.findByRole('button', { name: /try again/i }, { timeout: 5000 });
    await act(async () => { fireEvent.click(retry); });
    expect(await screen.findByText('Masala Chai', {}, { timeout: 5000 })).toBeInTheDocument();
  });
});
