// 9 Teas #15 (2026-10-23): with menu.settings.pwaGeofence the app attaches the
// phone's position to the order, and shows the server's "you need to be at the
// shop" refusal instead of a generic error.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act, fireEvent, waitFor } from '@testing-library/react';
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

const ITEM = { _id: 'i1', name: 'Masala Chai', isAvailable: true, price: 20, category: 'Chai' };
let geofence;
let fetchMock;

function CartStub() {
  const ctx = useCustomerSession();
  return (
    <div>
      <button onClick={() => ctx.addToCart(ITEM, 1)}>add</button>
      <button onClick={() => ctx.handlePlaceOrder()}>place</button>
      <p data-testid="err">{ctx.error}</p>
    </div>
  );
}

beforeEach(() => {
  localStorage.clear();
  getMock.mockReset();
  postMock.mockReset();
  getMock.mockImplementation((url) => {
    if (url.includes('/public/tables/resolve')) {
      return Promise.resolve({ data: { restaurantId: 'R1', restaurantName: '9 Teas', tableId: 'T8', tableNumber: 8, isAc: true } });
    }
    if (/\/menu$/.test(url)) {
      return Promise.resolve({ data: { items: [ITEM], categories: [], restaurantName: '9 Teas', segment: 'cafe', settings: { pwaGeofence: geofence } } });
    }
    if (url.includes('/bestsellers')) return Promise.resolve({ data: { bestsellers: [] } });
    return Promise.resolve({ data: {} });
  });
  postMock.mockImplementation((url) => {
    if (url.includes('/public/tables/start-session')) return Promise.resolve({ data: { started: true, sessionId: 'S1' } });
    return Promise.resolve({ data: {} });
  });
  fetchMock = vi.fn(() => Promise.resolve({ json: () => Promise.resolve({ _id: 'O1', orderNumber: 'ORD-1', status: 'pending_approval', items: [] }) }));
  vi.stubGlobal('fetch', fetchMock);
  Object.defineProperty(navigator, 'geolocation', {
    configurable: true,
    value: { getCurrentPosition: vi.fn((ok) => ok({ coords: { latitude: 19.3066, longitude: 72.8621, accuracy: 30 } })) },
  });
});
afterEach(() => { vi.unstubAllGlobals(); });

async function openAndPlace() {
  await act(async () => {
    render(
      <MemoryRouter initialEntries={['/r/R1/t/TOK8']}>
        <Routes>
          <Route path="/r/:restaurantId/t/:tableToken/*" element={<CustomerSessionLayout />}>
            <Route path="menu" element={<CartStub />} />
          </Route>
        </Routes>
      </MemoryRouter>
    );
  });
  fireEvent.click(await screen.findByText('add', {}, { timeout: 5000 }));
  await act(async () => { fireEvent.click(screen.getByText('place')); });
}
const sentOrder = () => JSON.parse(fetchMock.mock.calls.find(([u]) => /\/orders$/.test(u))?.[1]?.body || 'null');

describe('placing an order — location check', () => {
  it('sends the phone position when the store runs the check', async () => {
    geofence = true;
    await openAndPlace();
    await waitFor(() => expect(sentOrder()).not.toBeNull());
    expect(sentOrder().customerLocation).toEqual({ lat: 19.3066, lng: 72.8621, accuracy: 30 });
  });

  it('never asks for location at a store without the check', async () => {
    geofence = false;
    await openAndPlace();
    await waitFor(() => expect(sentOrder()).not.toBeNull());
    expect(sentOrder().customerLocation).toBeUndefined();
    expect(navigator.geolocation.getCurrentPosition).not.toHaveBeenCalled();
  });

  it('still places the order when the customer refuses location', async () => {
    geofence = true;
    navigator.geolocation.getCurrentPosition = vi.fn((_ok, fail) => fail({ code: 1 }));
    await openAndPlace();
    await waitFor(() => expect(sentOrder()).not.toBeNull());
    expect(sentOrder().customerLocation).toBeUndefined();
  });

  it('shows the server\'s "be at the shop" message when the order is refused as too far', async () => {
    geofence = true;
    fetchMock.mockImplementation(() => Promise.resolve({ json: () => Promise.resolve({ error: 'TOO_FAR', message: 'You need to be at 9 Teas to order. Please scan the QR at your table.' }) }));
    await openAndPlace();
    await waitFor(() => expect(screen.getByTestId('err')).toHaveTextContent('You need to be at 9 Teas to order'));
  });
});
