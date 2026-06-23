// client/src/pages/owner/spotmap/__tests__/OrderScreen.test.jsx
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../../api/axiosInstance.js', () => ({
  default: { post: vi.fn(() => Promise.resolve({ data: { _id: 'ord1', tokenNumber: 3 } })) },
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
    fireEvent.click(screen.getByText('All'));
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
    // Counter uses "Punch (pay later)" for no-payment punch; use exact label
    fireEvent.click(screen.getByRole('button', { name: /punch \(pay later\)/i }));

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

  it('shows "Pay & punch" and "Punch (pay later)" buttons for counter target', () => {
    renderCounter();
    expect(screen.getByRole('button', { name: /pay & punch/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /punch \(pay later\)/i })).toBeTruthy();
  });

  it('shows "Skip KOT" toggle for counter target', () => {
    renderCounter();
    expect(screen.getByRole('checkbox', { name: /skip kot/i })).toBeTruthy();
  });

  it('dine-in target does NOT show Pay & punch or Skip KOT toggle', () => {
    renderOS(); // uses the spot target with tableId
    expect(screen.queryByRole('button', { name: /pay & punch/i })).toBeNull();
    expect(screen.queryByRole('checkbox', { name: /skip kot/i })).toBeNull();
  });

  it('"Pay & punch" opens SettleSheet in cart mode', async () => {
    renderCounter();
    fireEvent.click(screen.getByText('Cappuccino')); // add to cart
    // Click Pay & punch in the sidebar (first occurrence since sidebar is rendered for desktop)
    const payPunchBtns = screen.getAllByRole('button', { name: /pay & punch/i });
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
    const payPunchBtns = screen.getAllByRole('button', { name: /pay & punch/i });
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

  it('"Punch (pay later)" POSTs without paymentMethod', async () => {
    const onPunched = vi.fn();
    renderCounter({ onPunched });
    fireEvent.click(screen.getByText('Cappuccino'));
    fireEvent.click(screen.getByRole('button', { name: /punch \(pay later\)/i }));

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
    fireEvent.click(screen.getByRole('button', { name: /punch \(pay later\)/i }));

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
    fireEvent.click(screen.getByRole('button', { name: /punch \(pay later\)/i }));

    await waitFor(() => expect(axios.post).toHaveBeenCalled());
    const payload = axios.post.mock.calls[axios.post.mock.calls.length - 1][1];
    // skipKot should be absent or false
    expect(payload.skipKot).toBeFalsy();
  });
});
