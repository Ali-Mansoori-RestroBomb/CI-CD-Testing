// The DINE-IN captain's cart has to travel with the switch to the hub.
//
// The counter surface (ItemGridCart, reached from CounterMode) was wired first,
// and its test made the mechanism look complete because it rendered ItemGridCart
// with `target={{ tableId }}` — a shape production never passes to that component.
// The real dine-in punch screen is OrderScreen, mounted by SpotMapPage when a
// captain taps a spot, and it held its own `cart`/`charges`/customer state with no
// handoff at all: a captain half-way through a 70-table floor lost everything typed
// the instant the line dropped and the tablet jumped to the hub.
//
// So this file renders OrderScreen with EXACTLY the props SpotMapPage:705 passes —
// nothing invented — and drives it through the item grid the way a captain does.
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../../api/axiosInstance.js', () => ({
  default: {
    post: vi.fn(() => Promise.resolve({ data: { _id: 'ord1', tokenNumber: 4 } })),
    // connectionStore pings /health at import time. Rejecting is the honest answer
    // for a test with no server, and the store already treats it as one data point.
    get: vi.fn(() => Promise.reject(new Error('no server in a test'))),
  },
}));
vi.mock('qrcode.react', () => ({ QRCodeSVG: () => <svg /> }));
vi.mock('../../../../api/spotmap.js', () => ({ getPendingWaitlistGuest: vi.fn(() => Promise.resolve(null)) }));

import OrderScreen from '../OrderScreen.jsx';
import { useConnectionStore } from '../../../../store/connectionStore.js';
import { buildHandoffUrl } from '../../../../services/hubSwitch.js';

const menu = [
  { _id: 'm1', name: 'Cappuccino', price: 180, category: 'Coffee', isVeg: true, isAvailable: true },
  { _id: 'm2', name: 'Croissant', price: 120, category: 'Bakery', isVeg: true, isAvailable: true },
];

// SpotMapPage builds this target for a tapped spot and passes nothing else in it.
const spotTarget = { tableId: 't1', label: 'Spot 5', isAc: false };

/** The dine-in branch of SpotMapPage, prop for prop. */
function renderDineIn() {
  return render(
    <OrderScreen
      fullscreen={false}
      restaurantId="r1"
      target={spotTarget}
      menu={menu}
      favorites={menu}
      categoryColors={{}}
      fastOrderMode="both"
      fastKeys={{}}
      presetCharges={[]}
      offers={[]}
      restaurant={{ flags: {}, settings: { fastPos: {} } }}
      initialCart={[]}
      onPunched={vi.fn()}
      onBack={vi.fn()}
      onHold={vi.fn()}
    />,
  );
}

describe('dine-in punch screen — handing the cart to the hub', () => {
  beforeEach(() => {
    window.location.hash = '';
    useConnectionStore.setState({ pendingCart: null });
  });

  it('publishes the live cart so switchToHub has something to carry', async () => {
    renderDineIn();
    expect(useConnectionStore.getState().pendingCart).toBeFalsy();

    fireEvent.click(screen.getByText('Cappuccino'));

    await waitFor(() => {
      const pending = useConnectionStore.getState().pendingCart;
      expect(pending).toBeTruthy();
      expect(pending.surface).toBe('spotmap-order');
      expect(pending.items).toHaveLength(1);
      expect(pending.items[0]).toMatchObject({ menuItemId: 'm1', quantity: 1 });
    });
  });

  it('publishes nothing while the cart is empty — an empty cart must not ride along', async () => {
    renderDineIn();
    await waitFor(() => expect(useConnectionStore.getState().pendingCart).toBeFalsy());
  });

  it('restores the cart handed over by the previous origin', async () => {
    const handed = {
      surface: 'spotmap-order',
      items: [{ menuItemId: 'm2', name: 'Croissant', price: 120, quantity: 2 }],
      charges: [],
    };
    const url = buildHandoffUrl('http://192.168.0.10:7180', '/spot-map', handed);
    window.location.hash = url.slice(url.indexOf('#'));

    renderDineIn();

    // Grid line + restored cart line.
    await waitFor(() => expect(screen.getAllByText('Croissant')).toHaveLength(2));
  });

  it('carries the charges and the customer row, which are lost with the cart otherwise', async () => {
    const handed = {
      surface: 'spotmap-order',
      items: [{ menuItemId: 'm2', name: 'Croissant', price: 120, quantity: 1 }],
      charges: [{ name: 'Cake cutting', amount: 50 }],
      customerName: 'Nikhil',
      customerPhone: '9876500011',
    };
    const url = buildHandoffUrl('http://192.168.0.10:7180', '/spot-map', handed);
    window.location.hash = url.slice(url.indexOf('#'));

    renderDineIn();

    await waitFor(() => expect(screen.getAllByText('Cake cutting').length).toBeGreaterThan(0));
    expect(screen.getByDisplayValue('Nikhil')).toBeTruthy();
    expect(screen.getByDisplayValue('9876500011')).toBeTruthy();
  });

  it('clears the fragment on restore, so a later reload cannot resurrect a stale cart', async () => {
    const handed = { surface: 'spotmap-order', items: [{ menuItemId: 'm2', name: 'Croissant', price: 120, quantity: 1 }] };
    const url = buildHandoffUrl('http://192.168.0.10:7180', '/spot-map', handed);
    window.location.hash = url.slice(url.indexOf('#'));

    renderDineIn();
    await waitFor(() => expect(window.location.hash).not.toContain('rbhandoff'));
  });

  it('stops publishing when the screen goes away, so a stale cart cannot ride along', async () => {
    const { unmount } = renderDineIn();
    fireEvent.click(screen.getByText('Cappuccino'));
    await waitFor(() => expect(useConnectionStore.getState().pendingCart).toBeTruthy());

    unmount();
    expect(useConnectionStore.getState().pendingCart).toBeFalsy();
  });

  it("ignores the counter surface's handoff — the two spot-map screens must not cross", async () => {
    const handed = { surface: 'spotmap-cart', items: [{ menuItemId: 'm2', name: 'Croissant', price: 120, quantity: 1 }] };
    const url = buildHandoffUrl('http://192.168.0.10:7180', '/spot-map', handed);
    window.location.hash = url.slice(url.indexOf('#'));

    renderDineIn();
    // Grid only — never a cart line.
    await waitFor(() => expect(screen.getAllByText('Croissant')).toHaveLength(1));
  });
});
