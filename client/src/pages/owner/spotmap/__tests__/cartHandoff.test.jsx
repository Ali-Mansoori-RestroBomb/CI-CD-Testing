// The in-flight cart has to travel WITH the navigation to the hub.
//
// Spec §3 lets the switch happen automatically, with no countdown, on exactly one
// condition: "Safe only because the in-flight cart travels with the navigation
// (§5)." The travelling half was built (buildHandoffUrl/readHandoff/clearHandoff,
// connectionStore.pendingCart) and then never wired to a punch screen — so the
// switch shipped without the thing that made it safe, and a counter operator
// mid-order lost the cart the instant the network dropped.
//
// These tests render the REAL punch surface. Browser storage is origin-scoped, so
// the hub origin's stores are a different, empty set — the fragment is the only
// thing that survives the jump, which is why nothing here reads localStorage.
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../../api/axiosInstance.js', () => ({
  default: {
    post: vi.fn(() => Promise.resolve({ data: { tokenNumber: 7 } })),
    // connectionStore pings /health at import time. Rejecting is the honest answer
    // for a test with no server, and the store already treats it as one data point.
    get: vi.fn(() => Promise.reject(new Error('no server in a test'))),
  },
}));

import ItemGridCart from '../ItemGridCart.jsx';
import { useConnectionStore } from '../../../../store/connectionStore.js';
import { buildHandoffUrl } from '../../../../services/hubSwitch.js';

const menu = [
  { _id: 'm1', name: 'Cappuccino', price: 180, category: 'Coffee' },
  { _id: 'm2', name: 'Croissant', price: 120, category: 'Bakery' },
];

describe('spot-map cart — handing the cart to the hub', () => {
  beforeEach(() => {
    window.location.hash = '';
    useConnectionStore.setState({ pendingCart: null });
  });

  it('publishes the live cart so switchToHub has something to carry', async () => {
    render(<ItemGridCart restaurantId="r1" menu={menu} favorites={menu} target={{ tableId: 't1' }} onPunched={() => {}} />);
    expect(useConnectionStore.getState().pendingCart).toBeFalsy();

    fireEvent.click(screen.getByText('Cappuccino'));

    await waitFor(() => {
      const pending = useConnectionStore.getState().pendingCart;
      expect(pending).toBeTruthy();
      expect(pending.items).toHaveLength(1);
      expect(pending.items[0]).toMatchObject({ menuItemId: 'm1', quantity: 1 });
    });
  });

  it('publishes nothing while the cart is empty — an empty cart must not ride along', async () => {
    render(<ItemGridCart restaurantId="r1" menu={menu} favorites={menu} target={{ tableId: 't1' }} onPunched={() => {}} />);
    await waitFor(() => expect(useConnectionStore.getState().pendingCart).toBeFalsy());
  });

  it('restores the cart handed over by the previous origin', async () => {
    const handed = {
      surface: 'spotmap-cart',
      items: [{ menuItemId: 'm2', name: 'Croissant', price: 120, quantity: 2 }],
      charges: [],
    };
    const url = buildHandoffUrl('http://192.168.0.10:7180', '/spot-map', handed);
    window.location.hash = url.slice(url.indexOf('#'));

    render(<ItemGridCart restaurantId="r1" menu={menu} favorites={menu} target={{ tableId: 't1' }} onPunched={() => {}} />);

    // Grid line + restored cart line.
    await waitFor(() => expect(screen.getAllByText('Croissant')).toHaveLength(2));
  });

  it('clears the fragment on restore, so a later reload cannot resurrect a stale cart', async () => {
    const handed = { surface: 'spotmap-cart', items: [{ menuItemId: 'm2', name: 'Croissant', price: 120, quantity: 1 }] };
    const url = buildHandoffUrl('http://192.168.0.10:7180', '/spot-map', handed);
    window.location.hash = url.slice(url.indexOf('#'));

    render(<ItemGridCart restaurantId="r1" menu={menu} favorites={menu} target={{ tableId: 't1' }} onPunched={() => {}} />);
    await waitFor(() => expect(window.location.hash).not.toContain('rbhandoff'));
  });

  it('stops publishing when the screen goes away, so a stale cart cannot ride along', async () => {
    const { unmount } = render(
      <ItemGridCart restaurantId="r1" menu={menu} favorites={menu} target={{ tableId: 't1' }} onPunched={() => {}} />,
    );
    fireEvent.click(screen.getByText('Cappuccino'));
    await waitFor(() => expect(useConnectionStore.getState().pendingCart).toBeTruthy());

    unmount();
    expect(useConnectionStore.getState().pendingCart).toBeFalsy();
  });

  it('ignores a handoff addressed to a different punch surface', async () => {
    const handed = { surface: 'qsr-pos', items: [{ menuItemId: 'm2', name: 'Croissant', price: 120, quantity: 1 }] };
    const url = buildHandoffUrl('http://192.168.0.10:7180', '/qsr-pos', handed);
    window.location.hash = url.slice(url.indexOf('#'));

    render(<ItemGridCart restaurantId="r1" menu={menu} favorites={menu} target={{ tableId: 't1' }} onPunched={() => {}} />);
    // Grid only — never a cart line.
    await waitFor(() => expect(screen.getAllByText('Croissant')).toHaveLength(1));
  });
});
