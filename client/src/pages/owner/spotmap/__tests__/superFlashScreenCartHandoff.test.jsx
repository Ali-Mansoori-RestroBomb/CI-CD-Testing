// Super Flash POS's punch screen also has to hand its cart to the hub — same
// mechanism as OrderScreen (see orderScreenCartHandoff.test.jsx), but on its own
// surface: SuperFlashScreen's cart lines and state shape differ from OrderScreen's
// (no isTakeaway toggle — this screen is always counter/takeaway), so pouring one
// screen's handoff into the other would restore nonsense. `charges` DOES ride
// along here, same as OrderScreen: SuperFlashScreen grew its own charges panel
// (addPresetCharge/addAdHocCharge/removeCharge) after this brief was written, and
// a charge typed but not yet punched must not vanish on a hub switch any more than
// a cart line would.
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../../api/axiosInstance.js', () => ({
  default: {
    post: vi.fn(() => Promise.resolve({ data: { order: { _id: 'ord1' } } })),
    get: vi.fn(() => Promise.reject(new Error('no server in a test'))),
  },
}));

import axios from '../../../../api/axiosInstance.js';
import SuperFlashScreen from '../SuperFlashScreen.jsx';
import { useConnectionStore } from '../../../../store/connectionStore.js';
import { buildHandoffUrl } from '../../../../services/hubSwitch.js';

const menu = [
  { _id: 'm1', name: 'Cold Coffee', price: 120, category: 'Beverages', isAvailable: true },
  { _id: 'm2', name: 'Fries', price: 99, category: 'Snacks', isAvailable: true },
];

function renderScreen(over = {}) {
  return render(
    <SuperFlashScreen
      restaurantId="r1"
      target={{ label: 'Counter' }}
      menu={menu}
      categoryColors={{}}
      presetCharges={[]}
      offers={[]}
      restaurant={{ _id: 'r1', settings: { fastPos: {} } }}
      fastKeys={{}}
      initialCart={[]}
      onPunched={vi.fn()}
      onBack={vi.fn()}
      onHold={vi.fn()}
      {...over}
    />,
  );
}

describe('Super Flash POS punch screen — handing the cart to the hub', () => {
  beforeEach(() => {
    window.location.hash = '';
    useConnectionStore.setState({ pendingCart: null });
  });

  it('publishes the live cart under its own surface, not spotmap-order', async () => {
    renderScreen();
    fireEvent.click(screen.getByRole('button', { name: /Cold Coffee/ }));
    await waitFor(() => {
      const pending = useConnectionStore.getState().pendingCart;
      expect(pending).toBeTruthy();
      expect(pending.surface).toBe('super-flash-order');
      expect(pending.items).toHaveLength(1);
      expect(pending.items[0]).toMatchObject({ menuItemId: 'm1', quantity: 1 });
    });
  });

  it('publishes nothing while the cart is empty', async () => {
    renderScreen();
    await waitFor(() => expect(useConnectionStore.getState().pendingCart).toBeFalsy());
  });

  it('restores a cart handed over on the super-flash-order surface', async () => {
    const handed = {
      surface: 'super-flash-order',
      items: [{ menuItemId: 'm2', name: 'Fries', price: 99, quantity: 2 }],
    };
    const url = buildHandoffUrl('http://192.168.0.10:7180', '/spot-map', handed);
    window.location.hash = url.slice(url.indexOf('#'));
    renderScreen();
    await waitFor(() => expect(screen.getAllByText('Fries').length).toBeGreaterThan(0));
  });

  it('carries the charges and the customer row, which are lost with the cart otherwise', async () => {
    const handed = {
      surface: 'super-flash-order',
      items: [{ menuItemId: 'm2', name: 'Fries', price: 99, quantity: 1 }],
      charges: [{ name: 'Packaging', amount: 20 }],
      customerName: 'Nikhil',
      customerPhone: '9876500011',
    };
    const url = buildHandoffUrl('http://192.168.0.10:7180', '/spot-map', handed);
    window.location.hash = url.slice(url.indexOf('#'));
    renderScreen();
    // The charge chip renders `{c.name} · {rupee(c.amount)}` as one text run (no
    // separate span per token, unlike OrderScreen's), so match by substring.
    await waitFor(() => expect(screen.getAllByText(/Packaging/).length).toBeGreaterThan(0));
    expect(screen.getByDisplayValue('Nikhil')).toBeTruthy();
    expect(screen.getByDisplayValue('9876500011')).toBeTruthy();
  });

  it('does NOT restore a cart handed over on the plain spotmap-order surface (different shape, must not cross)', async () => {
    const handed = {
      surface: 'spotmap-order',
      items: [{ menuItemId: 'm2', name: 'Fries', price: 99, quantity: 2 }],
      isTakeaway: true,
    };
    const url = buildHandoffUrl('http://192.168.0.10:7180', '/spot-map', handed);
    window.location.hash = url.slice(url.indexOf('#'));
    renderScreen();
    // Both the desktop sidebar and the mobile bottom bar render "Cart empty" in
    // jsdom (no responsive CSS to hide either) — assert none of them ever show
    // the wrong surface's cart line instead. "Fries" alone isn't a safe negative
    // assertion — it's also a menu-grid button label — so check the cart-line
    // format ("Fries ×2") and the item count in the header.
    await waitFor(() => expect(screen.getAllByText(/cart empty/i).length).toBeGreaterThan(0));
    expect(screen.getByText(/Cart · 0 items/)).toBeInTheDocument();
    expect(screen.queryByText(/Fries\s*×2/)).not.toBeInTheDocument();
  });
});

// Important #8 + #13 (final-review-findings.md): Super Flash POS has no UI of its
// own to create an open item, tag a line's upsell source, set a per-item note, or
// (when captureCustomer is off) collect a customer name/phone — a resumed/handed-
// off cart built on OrderScreen is the ONLY way any of these reach this screen, so
// this is the one place they're reachable to test at all.
describe('Super Flash POS punch screen — payload fields only reachable via a handed-off cart', () => {
  beforeEach(() => {
    window.location.hash = '';
    useConnectionStore.setState({ pendingCart: null });
    axios.post.mockClear();
  });

  async function punchHandedCart(handed, over = {}) {
    const url = buildHandoffUrl('http://192.168.0.10:7180', '/spot-map', handed);
    window.location.hash = url.slice(url.indexOf('#'));
    renderScreen(over);
    // Substring match, not exact: the cart line renders `{c.name} ×{c.quantity}`
    // as sibling text nodes (" ×1" trails the name in the same element), so an
    // exact getAllByText(name) never matches — same gotcha noted elsewhere in
    // this file for "Fries ×2".
    await waitFor(() => expect(screen.getAllByText(new RegExp(handed.items[0].name)).length).toBeGreaterThan(0));
    fireEvent.click(screen.getAllByRole('button', { name: /^pay$/i })[0]);
    fireEvent.click(screen.getByRole('button', { name: /^cash$/i }));
    fireEvent.click(screen.getByRole('button', { name: /pay & punch/i }));
    await waitFor(() => expect(axios.post).toHaveBeenCalledWith('/restaurants/r1/orders/manual', expect.anything()));
    return axios.post.mock.calls.find(([u]) => u === '/restaurants/r1/orders/manual')[1];
  }

  it('an open item punches with isOpenItem+name, never menuItemId', async () => {
    const payload = await punchHandedCart({
      surface: 'super-flash-order',
      items: [{ lineId: 'open-1', isOpenItem: true, name: 'Wafer', price: 15, quantity: 1 }],
    });
    expect(payload.items).toEqual([expect.objectContaining({ isOpenItem: true, name: 'Wafer', price: 15, quantity: 1 })]);
    expect(payload.items[0].menuItemId).toBeUndefined();
  });

  it('forwards an upsell-tagged line\'s source', async () => {
    const payload = await punchHandedCart({
      surface: 'super-flash-order',
      items: [{ menuItemId: 'm2', name: 'Fries', price: 99, quantity: 1, source: 'upsell' }],
    });
    expect(payload.items[0]).toMatchObject({ menuItemId: 'm2', source: 'upsell' });
  });

  it('forwards a per-item instructions note, trimmed', async () => {
    const payload = await punchHandedCart({
      surface: 'super-flash-order',
      items: [{ menuItemId: 'm2', name: 'Fries', price: 99, quantity: 1, instructions: '  less spicy  ' }],
    });
    expect(payload.items[0]).toMatchObject({ menuItemId: 'm2', instructions: 'less spicy' });
  });

  it('does not forward customerName/customerPhone when captureCustomer is off', async () => {
    const payload = await punchHandedCart(
      {
        surface: 'super-flash-order',
        items: [{ menuItemId: 'm2', name: 'Fries', price: 99, quantity: 1 }],
        customerName: 'Nikhil',
        customerPhone: '9876500011',
      },
      { restaurant: { _id: 'r1', settings: { fastPos: { captureCustomer: false } } } },
    );
    expect(payload.customerName).toBeUndefined();
    expect(payload.customerPhone).toBeUndefined();
  });
});
