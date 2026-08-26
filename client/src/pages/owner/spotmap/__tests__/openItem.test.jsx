/**
 * Open items on Fast POS — a dish the menu does not have, typed by name and price.
 *
 * Two ways in. Typing `open` is what the owner asked for after seeing it in
 * Petpooja. Offering it when a search finds nothing is the one that will get
 * used, because that is the moment the cashier discovers the dish is missing.
 *
 * Spec: docs/superpowers/specs/2026-08-22-open-items-design.md
 */
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../../api/axiosInstance.js', () => ({
  default: { post: vi.fn(() => Promise.resolve({ data: { _id: 'ord1' } })) },
}));
vi.mock('qrcode.react', () => ({ QRCodeSVG: () => <svg /> }));

import axios from '../../../../api/axiosInstance.js';
import OrderScreen from '../OrderScreen.jsx';

const menu = [{ _id: 'm1', name: 'Cappuccino', price: 180, category: 'Coffee', isVeg: true }];
const withOpenItems = (on) => ({
  flags: on ? { openItems: true } : {},
  settings: { fastPos: {}, categoryColors: {}, discounts: [], charges: [] },
  paymentConfig: { upiId: null },
});

function renderOS({ openItems = true, ...overrides } = {}) {
  return render(
    <OrderScreen
      restaurantId="r1"
      menu={menu}
      favorites={menu}
      categoryColors={{}}
      fastOrderMode="both"
      presetCharges={[]}
      offers={[]}
      restaurant={withOpenItems(openItems)}
      target={{ tableId: 't1', label: 'Spot 3' }}
      onPunched={vi.fn()}
      onBack={vi.fn()}
      onHold={vi.fn()}
      {...overrides}
    />,
  );
}

const search = () => screen.getByPlaceholderText(/search/i);
const openDialog = () => screen.getByRole('dialog', { name: /add open item/i });

describe('open items — entry points', () => {
  beforeEach(() => axios.post.mockClear());

  it('typing "open" opens the dialog', async () => {
    renderOS();
    fireEvent.change(search(), { target: { value: 'open' } });
    await waitFor(() => expect(openDialog()).toBeTruthy());
  });

  it('"open" is matched as the WHOLE query, never a substring', async () => {
    // 13 menu items platform-wide have "open" in their name — a cashier
    // searching for one must still be able to find it.
    renderOS();
    fireEvent.change(search(), { target: { value: 'open bao' } });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('a search with no results offers the typed text as an open item', async () => {
    renderOS();
    fireEvent.change(search(), { target: { value: 'wafer' } });
    const add = await screen.findByRole('button', { name: /add .*wafer.* as an open item/i });
    fireEvent.click(add);
    await waitFor(() => expect(openDialog()).toBeTruthy());
    // Pre-filled, so the cashier does not retype what they just typed.
    expect(screen.getByLabelText(/item name/i).value).toBe('wafer');
  });

  it('neither entry point exists when the outlet lacks the flag', async () => {
    renderOS({ openItems: false });
    fireEvent.change(search(), { target: { value: 'open' } });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    fireEvent.change(search(), { target: { value: 'wafer' } });
    expect(screen.queryByRole('button', { name: /as an open item/i })).toBeNull();
  });
});

describe('open items — the dialog', () => {
  beforeEach(() => axios.post.mockClear());

  const openIt = async () => {
    renderOS();
    fireEvent.change(search(), { target: { value: 'open' } });
    await waitFor(() => expect(openDialog()).toBeTruthy());
  };

  it('will not add without a name and a price above zero', async () => {
    await openIt();
    const submit = screen.getByRole('button', { name: /add to cart/i });
    expect(submit).toBeDisabled();

    fireEvent.change(screen.getByLabelText(/item name/i), { target: { value: 'Wafer' } });
    expect(submit).toBeDisabled(); // still no price

    fireEvent.change(screen.getByLabelText(/price/i), { target: { value: '0' } });
    expect(submit).toBeDisabled(); // zero is a comp, not a sale

    fireEvent.change(screen.getByLabelText(/price/i), { target: { value: '20' } });
    expect(submit).toBeEnabled();
  });

  it('adds the line to the cart and closes', async () => {
    await openIt();
    fireEvent.change(screen.getByLabelText(/item name/i), { target: { value: 'Wafer packet' } });
    fireEvent.change(screen.getByLabelText(/price/i), { target: { value: '20' } });
    fireEvent.click(screen.getByRole('button', { name: /add to cart/i }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getAllByText('Wafer packet').length).toBeGreaterThan(0);
  });

  it('punches it as an open line — no menuItemId, name and price carried', async () => {
    await openIt();
    fireEvent.change(screen.getByLabelText(/item name/i), { target: { value: 'Wafer packet' } });
    fireEvent.change(screen.getByLabelText(/price/i), { target: { value: '20' } });
    fireEvent.change(screen.getByLabelText(/qty/i), { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: /add to cart/i }));

    fireEvent.click(screen.getAllByRole('button', { name: /punch/i })[0]);

    await waitFor(() => expect(axios.post).toHaveBeenCalled());
    const payload = axios.post.mock.calls.at(-1)[1];
    const line = payload.items.find((i) => i.isOpenItem);
    expect(line).toMatchObject({ isOpenItem: true, name: 'Wafer packet', price: 20, quantity: 2 });
    expect(line).not.toHaveProperty('menuItemId');
  });

  it('two open lines at different prices stay separate, not merged', async () => {
    await openIt();
    const add = async (name, price) => {
      fireEvent.change(screen.getByLabelText(/item name/i), { target: { value: name } });
      fireEvent.change(screen.getByLabelText(/price/i), { target: { value: price } });
      fireEvent.click(screen.getByRole('button', { name: /add to cart/i }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    };
    await add('Wafer', '20');
    fireEvent.change(search(), { target: { value: 'open' } });
    await waitFor(() => expect(openDialog()).toBeTruthy());
    await add('Wafer', '35');

    fireEvent.click(screen.getAllByRole('button', { name: /punch/i })[0]);
    await waitFor(() => expect(axios.post).toHaveBeenCalled());
    const openLines = axios.post.mock.calls.at(-1)[1].items.filter((i) => i.isOpenItem);
    expect(openLines).toHaveLength(2);
    expect(openLines.map((l) => l.price).sort()).toEqual([20, 35]);
  });

  it('Cancel adds nothing', async () => {
    await openIt();
    fireEvent.change(screen.getByLabelText(/item name/i), { target: { value: 'Wafer' } });
    fireEvent.change(screen.getByLabelText(/price/i), { target: { value: '20' } });
    fireEvent.click(screen.getByRole('button', { name: /cancel/i }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.queryByText('Wafer')).toBeNull();
  });
});

describe('open items — no GST on the open line', () => {
  beforeEach(() => axios.post.mockClear());
  const withGst = { ...withOpenItems(true), settings: { ...withOpenItems(true).settings, gstRatePercent: 5 } };

  it('the cart total before punching does not tax the open item', async () => {
    renderOS({ restaurant: withGst });
    fireEvent.change(search(), { target: { value: 'open' } });
    await waitFor(() => expect(openDialog()).toBeTruthy());
    fireEvent.change(screen.getByLabelText(/item name/i), { target: { value: 'Wafer packet' } });
    fireEvent.change(screen.getByLabelText(/price/i), { target: { value: '100' } });
    fireEvent.click(screen.getByRole('button', { name: /add to cart/i }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    // GST rows render (proves gstRatePercent is wired), and 5% of a ₹100
    // open item would be ₹5 — none of the CGST/SGST cells should show that.
    await waitFor(() => expect(screen.getAllByText(/CGST/).length).toBeGreaterThan(0));
    expect(screen.queryAllByText('₹5.00')).toHaveLength(0);
    // Total is the open item's own price, untaxed: ₹100, not ₹105.
    expect(screen.getAllByText('₹100').length).toBeGreaterThan(0);
    expect(screen.queryAllByText('₹105')).toHaveLength(0);
  });
});
