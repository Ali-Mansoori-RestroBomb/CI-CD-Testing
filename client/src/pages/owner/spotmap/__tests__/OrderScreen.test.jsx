// client/src/pages/owner/spotmap/__tests__/OrderScreen.test.jsx
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../../api/axiosInstance.js', () => ({
  // get: SettleSheet's customer lookups (by-phone / search) run on counter bills too.
  default: { post: vi.fn(() => Promise.resolve({ data: { _id: 'ord1', tokenNumber: 3 } })), get: vi.fn(() => Promise.resolve({ data: {} })) },
}));

// SettleSheet uses qrcode.react — provide a simple stub so it renders without error
vi.mock('qrcode.react', () => ({
  QRCodeSVG: ({ value }) => <svg data-testid="upi-qr" data-value={value} />,
}));

import axios from '../../../../api/axiosInstance.js';
import OrderScreen from '../OrderScreen.jsx';

const RESTAURANT_ID = 'r1';
const menu = [
  { _id: 'm1', name: 'Cappuccino', price: 180, category: 'Coffee', isVeg: true },
  { _id: 'm2', name: 'Burger', price: 250, category: 'Food', isVeg: false },
];
const favorites = [menu[0]];
const categoryColors = { Coffee: '#ef4444', Food: '#3b82f6' };
const target = { tableId: 't1', label: 'Spot 3' };

function renderOS(overrides = {}) {
  return render(
    <OrderScreen
      restaurantId={RESTAURANT_ID}
      menu={menu}
      favorites={favorites}
      categoryColors={categoryColors}
      fastOrderMode="both"
      presetCharges={[]}
      offers={[]}
      target={target}
      onPunched={vi.fn()}
      onBack={vi.fn()}
      onHold={vi.fn()}
      {...overrides}
    />
  );
}

describe('OrderScreen', () => {
  beforeEach(() => {
    axios.post.mockClear();
  });

  it('renders a search input', () => {
    renderOS();
    expect(screen.getByPlaceholderText(/search/i)).toBeTruthy();
  });

  it('category bar container has overflow-x class and renders a colour from categoryColors', () => {
    const { container } = renderOS();
    // The horizontal-scroll wrapper must have the class
    const bar = container.querySelector('.overflow-x-auto');
    expect(bar).toBeTruthy();
    // At least one chip should carry the Coffee colour
    const html = container.innerHTML;
    expect(html).toContain('#ef4444');
  });

  it('renders both menu items after switching to All', () => {
    renderOS();
    // switch to All category so both items are visible
    fireEvent.click(screen.getByTestId('chip-all'));
    expect(screen.getByText('Cappuccino')).toBeTruthy();
    expect(screen.getByText('Burger')).toBeTruthy();
  });

  it('customer name + phone inputs are visible by default', () => {
    renderOS();
    expect(screen.getByPlaceholderText(/customer name/i)).toBeTruthy();
    expect(screen.getByPlaceholderText(/mobile/i)).toBeTruthy();
  });

  it('punch POST body includes customerName, customerPhone, and items', async () => {
    const onPunched = vi.fn();
    renderOS({ onPunched });

    // fill customer details
    fireEvent.change(screen.getByPlaceholderText(/customer name/i), { target: { value: 'Rahul' } });
    fireEvent.change(screen.getByPlaceholderText(/mobile/i), { target: { value: '9876543210' } });

    // add Cappuccino to cart
    fireEvent.click(screen.getByText('Cappuccino'));

    // click Punch
    fireEvent.click(screen.getByRole('button', { name: /punch/i }));

    await waitFor(() =>
      expect(axios.post).toHaveBeenCalledWith(
        `/restaurants/${RESTAURANT_ID}/orders/manual`,
        expect.objectContaining({
          customerName: 'Rahul',
          customerPhone: '9876543210',
          items: expect.arrayContaining([
            expect.objectContaining({ menuItemId: 'm1', quantity: 1 }),
          ]),
        })
      )
    );
    await waitFor(() => expect(onPunched).toHaveBeenCalled());
  });

  it('Hold calls onHold with the current cart', () => {
    const onHold = vi.fn();
    renderOS({ onHold });
    fireEvent.click(screen.getByText('Cappuccino'));
    fireEvent.click(screen.getByRole('button', { name: /hold/i }));
    expect(onHold).toHaveBeenCalledWith(
      expect.arrayContaining([expect.objectContaining({ menuItemId: 'm1' })])
    );
  });

  it('does not show Dine-in/Takeaway toggle when fastOrderMode is dine_in', () => {
    renderOS({ fastOrderMode: 'dine_in' });
    expect(screen.queryByRole('button', { name: /takeaway/i })).toBeNull();
  });

  it('shows Dine-in/Takeaway toggle when fastOrderMode is both', () => {
    renderOS({ fastOrderMode: 'both' });
    expect(screen.getByRole('button', { name: /dine.in/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /takeaway/i })).toBeTruthy();
  });

  it('filters items by search query', () => {
    renderOS();
    fireEvent.change(screen.getByPlaceholderText(/search/i), { target: { value: 'cap' } });
    expect(screen.getByText('Cappuccino')).toBeTruthy();
    expect(screen.queryByText('Burger')).toBeNull();
  });

  it('punch payload has tableId for spot target', async () => {
    renderOS();
    fireEvent.click(screen.getByText('Cappuccino'));
    fireEvent.click(screen.getByRole('button', { name: /punch/i }));
    await waitFor(() =>
      expect(axios.post).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ tableId: 't1' })
      )
    );
  });

  it('counter takeaway payload has orderType and isTakeaway=true, no tableId', async () => {
    const counterTarget = { label: 'Counter' }; // no tableId
    renderOS({ fastOrderMode: 'takeaway', target: counterTarget });

    // in takeaway mode, toggle should not be visible, isTakeaway defaults to true
    fireEvent.click(screen.getByText('Cappuccino'));
    // Counter uses "Continue order" for the no-payment punch (an open token tab)
    fireEvent.click(screen.getByRole('button', { name: /continue order/i }));

    await waitFor(() =>
      expect(axios.post).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          orderType: 'counter',
          isTakeaway: true,
        })
      )
    );

    // Ensure payload does NOT include tableId
    const calls = axios.post.mock.calls;
    expect(calls[calls.length - 1][1]).not.toHaveProperty('tableId');
  });

  it('dine-in spot payload does not include isTakeaway', async () => {
    renderOS({ fastOrderMode: 'both' });
    fireEvent.click(screen.getByText('Cappuccino'));
    fireEvent.click(screen.getByRole('button', { name: /punch/i }));

    await waitFor(() => {
      const calls = axios.post.mock.calls;
      const payload = calls[calls.length - 1][1];
      expect(payload).toHaveProperty('tableId', 't1');
      expect(payload).not.toHaveProperty('isTakeaway');
    });
  });

  it('toggling Takeaway on a spot routes to counter/takeaway with no tableId', async () => {
    renderOS({ fastOrderMode: 'both' }); // target has tableId t1
    // switch the Dine-in/Takeaway toggle to Takeaway
    fireEvent.click(screen.getByRole('button', { name: /takeaway/i }));
    fireEvent.click(screen.getByText('Cappuccino'));
    fireEvent.click(screen.getByRole('button', { name: /punch/i }));

    await waitFor(() => {
      const payload = axios.post.mock.calls[axios.post.mock.calls.length - 1][1];
      expect(payload.orderType).toBe('counter');
      expect(payload.isTakeaway).toBe(true);
      expect(payload).not.toHaveProperty('tableId');
    });
  });
});

// ─── Counter / Pay-&-punch tests ───────────────────────────────────────────────

const DISCOUNTS = [{ name: '10% Off', type: 'percent', value: 10 }];
const UPI_ID = 'shop@upi';

function renderCounter(overrides = {}) {
  return render(
    <OrderScreen
      restaurantId={RESTAURANT_ID}
      menu={menu}
      favorites={favorites}
      categoryColors={categoryColors}
      fastOrderMode="both"
      presetCharges={[]}
      offers={[]}
      discounts={DISCOUNTS}
      upiId={UPI_ID}
      target={{ label: 'Counter' }} // no tableId → counter
      onPunched={vi.fn()}
      onBack={vi.fn()}
      onHold={vi.fn()}
      {...overrides}
    />
  );
}

describe('OrderScreen — counter Pay-&-punch footer', () => {
  beforeEach(() => {
    axios.post.mockClear();
  });

  it('shows "Pay now" and "Continue order" buttons for counter target', () => {
    renderCounter();
    expect(screen.getByRole('button', { name: /pay now/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /continue order/i })).toBeTruthy();
  });

  it('shows "Skip KOT" toggle for counter target', () => {
    renderCounter();
    expect(screen.getByRole('checkbox', { name: /skip kot/i })).toBeTruthy();
  });

  it('dine-in target does NOT show Pay now — settling a table happens at the bill', () => {
    renderOS(); // uses the spot target with tableId
    expect(screen.queryByRole('button', { name: /pay now/i })).toBeNull();
  });

  // Skip KOT used to be counter-only, in the UI and in the server rule, so a
  // captain re-ringing something the kitchen was already making had no way to
  // stop a duplicate ticket. It is a per-order choice on every channel now.
  it('dine-in target DOES show the Skip KOT toggle', () => {
    renderOS();
    expect(screen.getAllByRole('checkbox', { name: /skip kot/i }).length).toBeGreaterThan(0);
  });

  it('"Pay now" opens SettleSheet in cart mode', async () => {
    renderCounter();
    fireEvent.click(screen.getByText('Cappuccino')); // add to cart
    // Click Pay now in the sidebar (first occurrence since sidebar is rendered for desktop)
    const payPunchBtns = screen.getAllByRole('button', { name: /pay now/i });
    fireEvent.click(payPunchBtns[0]);
    // SettleSheet should be visible — it renders as role="dialog"
    await waitFor(() => expect(screen.getByRole('dialog')).toBeTruthy());
    // The primary CTA in the dialog also has aria-label "Pay & punch"
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('button', { name: /pay & punch/i })).toBeTruthy();
  });

  it('confirming SettleSheet with cash calls punch endpoint with paymentMethod:cash', async () => {
    const onPunched = vi.fn();
    renderCounter({ onPunched });
    fireEvent.click(screen.getByText('Cappuccino'));
    // Open settle sheet
    const payPunchBtns = screen.getAllByRole('button', { name: /pay now/i });
    fireEvent.click(payPunchBtns[0]);

    // SettleSheet opens; Cash is default — click the primary confirm button inside the dialog
    await waitFor(() => screen.getByRole('dialog'));
    const dialog = screen.getByRole('dialog');
    // The primary CTA in SettleSheet has the primaryLabel ("Pay & punch") as aria-label
    fireEvent.click(within(dialog).getByRole('button', { name: /pay & punch/i }));

    await waitFor(() =>
      expect(axios.post).toHaveBeenCalledWith(
        `/restaurants/${RESTAURANT_ID}/orders/manual`,
        expect.objectContaining({
          paymentMethod: 'cash',
          orderType: 'counter',
        })
      )
    );
    await waitFor(() => expect(onPunched).toHaveBeenCalled());
  });

  it('"Continue order" POSTs without paymentMethod', async () => {
    const onPunched = vi.fn();
    renderCounter({ onPunched });
    fireEvent.click(screen.getByText('Cappuccino'));
    fireEvent.click(screen.getByRole('button', { name: /continue order/i }));

    await waitFor(() =>
      expect(axios.post).toHaveBeenCalledWith(
        `/restaurants/${RESTAURANT_ID}/orders/manual`,
        expect.objectContaining({ orderType: 'counter' })
      )
    );

    const calls = axios.post.mock.calls;
    const payload = calls[calls.length - 1][1];
    expect(payload).not.toHaveProperty('paymentMethod');
    expect(payload).not.toHaveProperty('paymentSplits');
    await waitFor(() => expect(onPunched).toHaveBeenCalled());
  });

  it('toggling Skip KOT then punching sends skipKot:true', async () => {
    renderCounter();
    fireEvent.click(screen.getByText('Cappuccino'));
    fireEvent.click(screen.getByRole('checkbox', { name: /skip kot/i })); // toggle ON
    fireEvent.click(screen.getByRole('button', { name: /continue order/i }));

    await waitFor(() =>
      expect(axios.post).toHaveBeenCalledWith(
        `/restaurants/${RESTAURANT_ID}/orders/manual`,
        expect.objectContaining({ skipKot: true })
      )
    );
  });

  it('when Skip KOT is off, skipKot is not sent (or false)', async () => {
    renderCounter();
    fireEvent.click(screen.getByText('Cappuccino'));
    // Do NOT toggle Skip KOT
    fireEvent.click(screen.getByRole('button', { name: /continue order/i }));

    await waitFor(() => expect(axios.post).toHaveBeenCalled());
    const payload = axios.post.mock.calls[axios.post.mock.calls.length - 1][1];
    // skipKot should be absent or false
    expect(payload.skipKot).toBeFalsy();
  });

  // The bug this session actually hit: the checkbox was added to the dine-in
  // footer, and the SERVER honours skipKot on a table punch — but the DINE-IN
  // branch of the payload builder never attached the flag to the request at
  // all, only the counter and delivery branches did. Checking the box on a
  // table did nothing; the counter-target test above could not have caught it.
  it('toggling Skip KOT on a DINE-IN table punch sends skipKot:true', async () => {
    renderOS({ fastOrderMode: 'both' }); // target has tableId t1 — see top of file
    fireEvent.click(screen.getByText('Cappuccino'));
    // Sidebar and mobile sheet both render in jsdom (no real viewport to hide
    // one), so every dine-in control appears twice — [0] is the sidebar copy.
    fireEvent.click(screen.getAllByRole('checkbox', { name: /skip kot/i })[0]);
    fireEvent.click(screen.getAllByRole('button', { name: /punch/i })[0]);

    await waitFor(() =>
      expect(axios.post).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ tableId: 't1', skipKot: true })
      )
    );
  });

  it('a dine-in table punch with Skip KOT left OFF does not send it', async () => {
    renderOS({ fastOrderMode: 'both' });
    fireEvent.click(screen.getByText('Cappuccino'));
    // Do NOT toggle Skip KOT
    fireEvent.click(screen.getAllByRole('button', { name: /punch/i })[0]);

    await waitFor(() => expect(axios.post).toHaveBeenCalled());
    const payload = axios.post.mock.calls.at(-1)[1];
    expect(payload.tableId).toBe('t1');
    expect(payload.skipKot).toBeFalsy();
  });
});

// ─── Counter Pay & punch — e-bill (SettleSheet's "Settle & e-bill") ─────────
//
// SettleSheet only shows "Settle & e-bill" when its `ebillEnabled` prop is true,
// but OrderScreen's counter SettleSheet (~2841-2865) never passed that prop, so
// the button never rendered here. And even when it did (mode="cart"), punchWithPayload
// forwarded only paymentMethod/paymentSplits from the sheet's onConfirm body —
// sendEbill, print, and the sheet's own customerName/customerPhone were dropped,
// so the e-bill never actually sent and "Settle" (no print) still printed.
describe('OrderScreen — counter Pay & punch e-bill', () => {
  const ebillRestaurant = { settings: { whatsapp: { ebillEnabled: true } } };

  beforeEach(() => axios.post.mockClear());

  it('shows "Settle & e-bill" only when restaurant.settings.whatsapp.ebillEnabled is true', async () => {
    renderCounter({ restaurant: ebillRestaurant });
    fireEvent.click(screen.getByText('Cappuccino'));
    fireEvent.click(screen.getAllByRole('button', { name: /pay now/i })[0]);
    await waitFor(() => screen.getByRole('dialog'));
    expect(screen.getByRole('button', { name: /settle and send e-bill/i })).toBeTruthy();
  });

  it('does not show "Settle & e-bill" when the setting is off (or absent)', async () => {
    renderCounter();
    fireEvent.click(screen.getByText('Cappuccino'));
    fireEvent.click(screen.getAllByRole('button', { name: /pay now/i })[0]);
    await waitFor(() => screen.getByRole('dialog'));
    expect(screen.queryByRole('button', { name: /settle and send e-bill/i })).toBeNull();
  });

  it('"Settle & e-bill" forwards sendEbill:true, print:false, and the customer details to the punch payload', async () => {
    const onPunched = vi.fn();
    renderCounter({ restaurant: ebillRestaurant, onPunched });
    // CustomerAutocomplete's header variant (OrderScreen's top-bar inputs) uses
    // aria-label "Customer name"/"Mobile number" — its placeholder text is just
    // "Name"/"Phone" (too ambiguous to query by placeholder here).
    fireEvent.change(screen.getByLabelText('Customer name'), { target: { value: 'Rahul' } });
    fireEvent.change(screen.getByLabelText('Mobile number'), { target: { value: '9876543210' } });
    fireEvent.click(screen.getByText('Cappuccino'));
    fireEvent.click(screen.getAllByRole('button', { name: /pay now/i })[0]);
    await waitFor(() => screen.getByRole('dialog'));
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: /settle and send e-bill/i }));

    await waitFor(() =>
      expect(axios.post).toHaveBeenCalledWith(
        `/restaurants/${RESTAURANT_ID}/orders/manual`,
        expect.objectContaining({
          sendEbill: true,
          print: false,
          customerName: 'Rahul',
          customerPhone: '9876543210',
        })
      )
    );
    await waitFor(() => expect(onPunched).toHaveBeenCalled());
  });

  it('plain "Settle" (no print) forwards print:false without sendEbill', async () => {
    renderCounter({ restaurant: ebillRestaurant });
    fireEvent.click(screen.getByText('Cappuccino'));
    fireEvent.click(screen.getAllByRole('button', { name: /pay now/i })[0]);
    await waitFor(() => screen.getByRole('dialog'));
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: /settle without printing/i }));

    await waitFor(() =>
      expect(axios.post).toHaveBeenCalledWith(
        `/restaurants/${RESTAURANT_ID}/orders/manual`,
        expect.objectContaining({ print: false })
      )
    );
    const payload = axios.post.mock.calls.at(-1)[1];
    expect(payload).not.toHaveProperty('sendEbill');
  });
});

// ─── AC / non-AC zone pricing ───────────────────────────────────────────────

const ZONE_MENU = [
  {
    _id: 'mz', name: 'Latte', price: 200, category: 'Coffee', isVeg: true,
    priceVariants: [
      { key: 'ac', label: 'AC', price: 230 },
      { key: 'non_ac', label: 'Non-AC', price: 200 },
    ],
  },
  { _id: 'mp', name: 'PlainItem', price: 100, category: 'Food', isVeg: true }, // no variants
];

function renderZone(isAc, extra = {}) {
  return render(
    <OrderScreen
      restaurantId={RESTAURANT_ID}
      menu={ZONE_MENU}
      favorites={[ZONE_MENU[0]]}
      categoryColors={categoryColors}
      fastOrderMode="both"
      presetCharges={[]}
      offers={[]}
      target={{ tableId: 't1', label: 'Spot 16', isAc }}
      onPunched={vi.fn()}
      onBack={vi.fn()}
      onHold={vi.fn()}
      {...extra}
    />
  );
}

async function punchedItems() {
  await waitFor(() => expect(axios.post).toHaveBeenCalled());
  const payload = axios.post.mock.calls[axios.post.mock.calls.length - 1][1];
  return payload.items;
}

describe('OrderScreen — AC/non-AC zone pricing', () => {
  beforeEach(() => axios.post.mockClear());

  it('AC spot shows the AC variant price and charges it with variantKey ac', async () => {
    renderZone(true);
    // tile shows the AC price, not the base
    expect(screen.getAllByText('₹230').length).toBeGreaterThan(0);
    expect(screen.queryByText('₹200')).toBeNull();
    fireEvent.click(screen.getByText('Latte'));
    fireEvent.click(screen.getByRole('button', { name: /punch/i }));
    const items = await punchedItems();
    expect(items).toContainEqual(
      expect.objectContaining({ menuItemId: 'mz', price: 230, variantKey: 'ac', variantLabel: 'AC' })
    );
  });

  it('non-AC spot charges the non_ac variant price with variantKey non_ac', async () => {
    renderZone(false);
    expect(screen.getAllByText('₹200').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByText('Latte'));
    fireEvent.click(screen.getByRole('button', { name: /punch/i }));
    const items = await punchedItems();
    expect(items).toContainEqual(
      expect.objectContaining({ menuItemId: 'mz', price: 200, variantKey: 'non_ac', variantLabel: 'Non-AC' })
    );
  });

  it('item without variants uses base price on an AC spot (no variant tag)', async () => {
    renderZone(true);
    fireEvent.click(screen.getByTestId('chip-all')); // reveal PlainItem
    fireEvent.click(screen.getByText('PlainItem'));
    fireEvent.click(screen.getByRole('button', { name: /punch/i }));
    const items = await punchedItems();
    const line = items.find((i) => i.menuItemId === 'mp');
    expect(line.price).toBe(100);
    expect(line.variantKey).toBeUndefined();
  });

  it('counter target (no isAc) uses base price and sends no variant', async () => {
    renderZone(undefined, { target: { label: 'Counter' } });
    fireEvent.click(screen.getByText('Latte'));
    fireEvent.click(screen.getByRole('button', { name: /continue order/i }));
    const items = await punchedItems();
    const line = items.find((i) => i.menuItemId === 'mz');
    expect(line.price).toBe(200); // base, no zone
    expect(line.variantKey).toBeUndefined();
  });
});

// ─── Flash POS add-round mode ─────────────────────────────────────────────────

const ADD_ROUND_TARGET = { continueOrderId: 'o1', tokenNumber: 7, label: 'Token #7' };

describe('OrderScreen — Flash POS add-round mode', () => {
  beforeEach(() => {
    axios.post.mockClear();
  });

  it('shows a single "Add to token" action and no payment button', () => {
    renderCounter({ target: ADD_ROUND_TARGET });
    expect(screen.getAllByRole('button', { name: /add to token #7/i }).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: /pay now/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /continue order/i })).toBeNull();
  });

  it('POSTs the round to /round, not /orders/manual', async () => {
    const onPunched = vi.fn();
    renderCounter({ target: ADD_ROUND_TARGET, onPunched });
    fireEvent.click(screen.getByText('Cappuccino'));
    fireEvent.click(screen.getAllByRole('button', { name: /add to token #7/i })[0]);

    await waitFor(() =>
      expect(axios.post).toHaveBeenCalledWith(
        `/restaurants/${RESTAURANT_ID}/orders/o1/round`,
        expect.objectContaining({
          items: expect.arrayContaining([expect.objectContaining({ menuItemId: 'm1' })]),
        })
      )
    );
    await waitFor(() => expect(onPunched).toHaveBeenCalled());
  });

  it('carries no payment fields — money is only taken from the tab', async () => {
    renderCounter({ target: ADD_ROUND_TARGET });
    fireEvent.click(screen.getByText('Cappuccino'));
    fireEvent.click(screen.getAllByRole('button', { name: /add to token #7/i })[0]);

    await waitFor(() => expect(axios.post).toHaveBeenCalled());
    const payload = axios.post.mock.calls[axios.post.mock.calls.length - 1][1];
    expect(payload.paymentMethod).toBeUndefined();
    expect(payload.paymentSplits).toBeUndefined();
    expect(payload.orderType).toBeUndefined();
  });

  it('hides the dine-in / takeaway toggle — the tab already decided the channel', () => {
    renderCounter({ target: ADD_ROUND_TARGET, fastOrderMode: 'both' });
    expect(screen.queryByRole('button', { name: /^takeaway$/i })).toBeNull();
  });
});
