// The counter grid's half of the cart handoff.
//
// READ THIS BEFORE TREATING THIS FILE AS COVERAGE OF A SHIPPED SCREEN.
//
// `ItemGridCart` has exactly one importer in the whole client — `CounterMode.jsx`
// — and `CounterMode` has none: `27cb10d4 feat(fast-pos/E7): restructure
// SpotMapPage — drop toggle/lane` took it out of SpotMapPage, and nothing put it
// back. So no route reaches this component today. The screen that actually punches
// on the spot map, for BOTH the dine-in floor and the takeaway/counter lane, is
// `OrderScreen` (SpotMapPage:635 and :705) — its handoff is covered by
// `orderScreenCartHandoff.test.jsx`, and that is the file to read for the real
// surface.
//
// This file is kept because the component is kept, but it now renders through
// `CounterMode` with the props `CounterMode` actually passes down
// (`target={{ counter: true, isTakeaway: true }}`), rather than the dine-in
// `target={{ tableId }}` it used to invent. That invented prop is what made the
// mechanism look wired to the dine-in floor when it never was.
//
// Browser storage is origin-scoped, so the hub origin's stores are a different,
// empty set — the fragment is the only thing that survives the jump, which is why
// nothing here reads localStorage.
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

import CounterMode from '../CounterMode.jsx';
import { useConnectionStore } from '../../../../store/connectionStore.js';
import { buildHandoffUrl } from '../../../../services/hubSwitch.js';

const menu = [
  { _id: 'm1', name: 'Cappuccino', price: 180, category: 'Coffee' },
  { _id: 'm2', name: 'Croissant', price: 120, category: 'Bakery' },
];

/** CounterMode's own signature — it decides ItemGridCart's `target`, not the test. */
const renderCounter = () =>
  render(<CounterMode restaurantId="r1" menu={menu} favorites={menu} counterOrders={[]} onPunched={() => {}} />);

describe('counter grid — handing the cart to the hub', () => {
  beforeEach(() => {
    window.location.hash = '';
    useConnectionStore.setState({ pendingCart: null });
  });

  it('publishes the live cart so switchToHub has something to carry', async () => {
    renderCounter();
    expect(useConnectionStore.getState().pendingCart).toBeFalsy();

    fireEvent.click(screen.getByText('Cappuccino'));

    await waitFor(() => {
      const pending = useConnectionStore.getState().pendingCart;
      expect(pending).toBeTruthy();
      expect(pending.surface).toBe('spotmap-cart');
      expect(pending.items).toHaveLength(1);
      expect(pending.items[0]).toMatchObject({ menuItemId: 'm1', quantity: 1 });
    });
  });

  it('publishes nothing while the cart is empty — an empty cart must not ride along', async () => {
    renderCounter();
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

    renderCounter();

    // Grid line + restored cart line.
    await waitFor(() => expect(screen.getAllByText('Croissant')).toHaveLength(2));
  });

  it('clears the fragment on restore, so a later reload cannot resurrect a stale cart', async () => {
    const handed = { surface: 'spotmap-cart', items: [{ menuItemId: 'm2', name: 'Croissant', price: 120, quantity: 1 }] };
    const url = buildHandoffUrl('http://192.168.0.10:7180', '/spot-map', handed);
    window.location.hash = url.slice(url.indexOf('#'));

    renderCounter();
    await waitFor(() => expect(window.location.hash).not.toContain('rbhandoff'));
  });

  it('stops publishing when the screen goes away, so a stale cart cannot ride along', async () => {
    const { unmount } = renderCounter();
    fireEvent.click(screen.getByText('Cappuccino'));
    await waitFor(() => expect(useConnectionStore.getState().pendingCart).toBeTruthy());

    unmount();
    expect(useConnectionStore.getState().pendingCart).toBeFalsy();
  });

  it("ignores the dine-in screen's handoff — the two spot-map surfaces must not cross", async () => {
    const handed = { surface: 'spotmap-order', items: [{ menuItemId: 'm2', name: 'Croissant', price: 120, quantity: 1 }] };
    const url = buildHandoffUrl('http://192.168.0.10:7180', '/spot-map', handed);
    window.location.hash = url.slice(url.indexOf('#'));

    renderCounter();
    // Grid only — never a cart line.
    await waitFor(() => expect(screen.getAllByText('Croissant')).toHaveLength(1));
  });
});
