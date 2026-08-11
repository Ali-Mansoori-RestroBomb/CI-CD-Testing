// Setting a dine-in and a takeaway price on one menu item.
//
// The runtime for this already shipped (channelPrice.js resolves the price from the
// order's channel and the POS never shows a picker), but there was no way to SET it:
// Kill Your Cravings' 14 items were configured through the "Custom" template with the
// magic keys `dinein` / `takeaway` typed by hand.
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const { postMock, patchMock } = vi.hoisted(() => ({ postMock: vi.fn(), patchMock: vi.fn() }));
vi.mock('../../../api/axiosInstance.js', () => ({
  default: {
    get: vi.fn(() => Promise.resolve({ data: [] })),
    post: (...a) => postMock(...a),
    patch: (...a) => patchMock(...a),
  },
}));
vi.mock('../../owner/AddonsEditor.jsx', () => ({ default: () => null }));

import MenuItemDrawer from '../MenuItemDrawer.jsx';

const restaurant = (flags = {}, segment = 'cafe') => ({
  _id: 'r1', segment, flags: { channelPricing: true, ...flags },
});

const CHANNEL_ITEM = {
  _id: 'i1', name: 'Classic Red Pav Bhaji', category: 'Pav Bhaji', price: 230,
  priceVariants: [
    { key: 'dinein', label: 'Dine-in', price: 230 },
    { key: 'takeaway', label: 'Takeaway', price: 210 },
  ],
  variantType: 'custom',
};

function open(props = {}) {
  const merged = {
    open: true, mode: 'create', item: null, restaurant: restaurant(),
    categories: [{ name: 'Pav Bhaji' }], items: [], preparations: [], labels: {},
    flags: {}, onClose: vi.fn(), onSaved: vi.fn(), ...props,
  };
  render(<MenuItemDrawer {...merged} />);
  return merged;
}

const toggle = () => screen.getByLabelText(/charge a different amount when packed/i);

/**
 * Submit the form directly rather than clicking Save.
 *
 * jsdom's constraint validation gets step="0.01" wrong — it divides 230 by 0.01 in
 * floating point, lands on 22999.999…, and calls the field a step mismatch, so clicking
 * a submit button never fires onSubmit. That hits the drawer's own base Price input too,
 * not just these fields; real browsers accept the value.
 */
const submit = () => fireEvent.submit(document.querySelector('form'));

beforeEach(() => {
  postMock.mockReset().mockResolvedValue({ data: {} });
  patchMock.mockReset().mockResolvedValue({ data: {} });
});

describe('the flag gate', () => {
  it('is hidden when the outlet does not have the flag', () => {
    open({ restaurant: restaurant({ channelPricing: false }) });
    expect(screen.queryByText(/channel pricing/i)).toBeNull();
  });

  it('is hidden for a cloud kitchen, which has no dine-in', () => {
    open({ restaurant: restaurant({}, 'cloud_kitchen') });
    expect(screen.queryByText(/channel pricing/i)).toBeNull();
  });

  it('is shown when the flag is on', () => {
    open();
    expect(screen.getByText(/channel pricing/i)).toBeInTheDocument();
  });
});

describe('editing an item that already has channel prices', () => {
  it('opens with the toggle on and both prices filled', () => {
    open({ mode: 'edit', item: CHANNEL_ITEM });
    expect(toggle()).toBeChecked();
    expect(screen.getByLabelText(/dine-in price/i)).toHaveValue(230);
    expect(screen.getByLabelText(/takeaway price/i)).toHaveValue(210);
  });

  it('does not show them as size rows — they are not a choice staff make', () => {
    open({ mode: 'edit', item: CHANNEL_ITEM });
    expect(screen.getByLabelText(/add sizes/i)).not.toBeChecked();
    expect(screen.queryByLabelText(/size label/i)).toBeNull();
  });

  it('locks the sizes toggle, rather than letting it clobber the takeaway price', () => {
    open({ mode: 'edit', item: CHANNEL_ITEM });
    expect(screen.getByLabelText(/add sizes/i)).toBeDisabled();
  });
});

describe('what gets saved', () => {
  it('writes dinein first, then takeaway', async () => {
    open({ mode: 'edit', item: CHANNEL_ITEM });
    await userEvent.clear(screen.getByLabelText(/takeaway price/i));
    await userEvent.type(screen.getByLabelText(/takeaway price/i), '199');
    submit();
    await waitFor(() => expect(patchMock).toHaveBeenCalled());

    const body = patchMock.mock.calls[0][1];
    expect(body.priceVariants).toEqual([
      { key: 'dinein', label: 'Dine-in', price: 230 },
      { key: 'takeaway', label: 'Takeaway', price: 199 },
    ]);
  });

  it('sets the headline price to the dine-in price', async () => {
    // channelVariant() falls back to dine-in for any channel it does not recognise, so
    // the order of these two is load-bearing, not cosmetic.
    open({ mode: 'edit', item: CHANNEL_ITEM });
    submit();
    await waitFor(() => expect(patchMock).toHaveBeenCalled());
    expect(patchMock.mock.calls[0][1].price).toBe(230);
  });

  it('seeds both sides from the base price when first switched on', async () => {
    open();
    await userEvent.type(screen.getByLabelText(/^name/i), 'Masala Pav');
    await userEvent.type(screen.getByLabelText(/price \(₹\)/i), '180');
    await userEvent.click(toggle());
    expect(screen.getByLabelText(/dine-in price/i)).toHaveValue(180);
    expect(screen.getByLabelText(/takeaway price/i)).toHaveValue(180);
  });

  it('drops the variants entirely when switched back off', async () => {
    open({ mode: 'edit', item: CHANNEL_ITEM });
    await userEvent.click(toggle());
    submit();
    await waitFor(() => expect(patchMock).toHaveBeenCalled());
    expect(patchMock.mock.calls[0][1].priceVariants).toBeUndefined();
  });
});
