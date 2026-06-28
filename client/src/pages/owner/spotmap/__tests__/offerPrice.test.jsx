// client/src/pages/owner/spotmap/__tests__/offerPrice.test.jsx
// TDD: Task 6 — B3 display: dish-card happy-hour price (POS OrderScreen)
// Tests that items with offerPrice show strikethrough base + offerPrice,
// and that adding to cart uses offerPrice as the line price.
// AC/non-AC pricing must still layer correctly when offerPrice is present.
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../../api/axiosInstance.js', () => ({
  default: { post: vi.fn(() => Promise.resolve({ data: { _id: 'ord1', tokenNumber: 7 } })) },
}));
vi.mock('qrcode.react', () => ({
  QRCodeSVG: ({ value }) => <svg data-testid="upi-qr" data-value={value} />,
}));

import axios from '../../../../api/axiosInstance.js';
import OrderScreen from '../OrderScreen.jsx';

const RESTAURANT_ID = 'r1';
const target = { tableId: 't1', label: 'Spot 1' };

// Item with offerPrice below base
const menuWithOffer = [
  {
    _id: 'm1',
    name: 'Cappuccino',
    price: 180,
    category: 'Coffee',
    isVeg: true,
    isAvailable: true,
    offerPrice: 150,
  },
  {
    _id: 'm2',
    name: 'Burger',
    price: 250,
    category: 'Food',
    isVeg: false,
    isAvailable: true,
    // no offerPrice
  },
];

// Item with AC/non-AC variants AND an offerPrice
const menuWithVariantsAndOffer = [
  {
    _id: 'mz',
    name: 'Latte',
    price: 200,
    category: 'Coffee',
    isVeg: true,
    isAvailable: true,
    offerPrice: 160, // below both base (200) and AC variant (230)
    priceVariants: [
      { key: 'ac', label: 'AC', price: 230 },
      { key: 'non_ac', label: 'Non-AC', price: 200 },
    ],
  },
];

function renderOS(overrides = {}) {
  return render(
    <OrderScreen
      restaurantId={RESTAURANT_ID}
      menu={menuWithOffer}
      favorites={[menuWithOffer[0]]}
      categoryColors={{}}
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

describe('OrderScreen — offerPrice display on item card', () => {
  beforeEach(() => axios.post.mockClear());

  it('shows the offerPrice on the card (visible to user)', () => {
    renderOS();
    // offerPrice 150 must appear somewhere in item grid
    expect(screen.getAllByText('₹150').length).toBeGreaterThan(0);
  });

  it('shows the base price as struck-through when offerPrice is present', () => {
    const { container } = renderOS();
    // The base price should be in an element with line-through styling
    const strikethroughs = container.querySelectorAll('[class*="line-through"]');
    expect(strikethroughs.length).toBeGreaterThan(0);
    // The struck-through element should contain the base price
    const hasBase = Array.from(strikethroughs).some((el) => el.textContent.includes('180'));
    expect(hasBase).toBe(true);
  });

  it('item without offerPrice does NOT show strikethrough for its price', () => {
    const { container } = renderOS();
    // Switch to All to see Burger (no offerPrice)
    fireEvent.click(screen.getByTestId('chip-all'));
    // Burger at 250 — no strikethrough of 250
    const strikethroughs = container.querySelectorAll('[class*="line-through"]');
    // Strikethroughs only for Cappuccino base (180), not for Burger (250)
    const has250Strikethrough = Array.from(strikethroughs).some((el) => el.textContent.includes('250'));
    expect(has250Strikethrough).toBe(false);
  });

  it('adding an item with offerPrice sends offerPrice as the line price in the punch', async () => {
    const onPunched = vi.fn();
    renderOS({ onPunched });
    // Cappuccino is in favorites (default tab), click to add
    fireEvent.click(screen.getByText('Cappuccino'));
    fireEvent.click(screen.getByRole('button', { name: /punch/i }));

    await waitFor(() => expect(axios.post).toHaveBeenCalled());
    const payload = axios.post.mock.calls[axios.post.mock.calls.length - 1][1];
    const line = payload.items.find((i) => i.menuItemId === 'm1');
    // Must use offerPrice (150), not base (180)
    expect(line.price).toBe(150);
  });

  it('item without offerPrice still uses its base price in the punch', async () => {
    const onPunched = vi.fn();
    renderOS({ onPunched });
    // Switch to All to see Burger
    fireEvent.click(screen.getByTestId('chip-all'));
    fireEvent.click(screen.getByText('Burger'));
    fireEvent.click(screen.getByRole('button', { name: /punch/i }));

    await waitFor(() => expect(axios.post).toHaveBeenCalled());
    const payload = axios.post.mock.calls[axios.post.mock.calls.length - 1][1];
    const line = payload.items.find((i) => i.menuItemId === 'm2');
    expect(line.price).toBe(250);
  });

  it('offerPrice >= base price is NOT used (base price wins)', async () => {
    const menuNoOverride = [
      { _id: 'm3', name: 'Tea', price: 100, category: 'Drinks', isVeg: true, isAvailable: true, offerPrice: 120 },
    ];
    const onPunched = vi.fn();
    render(
      <OrderScreen
        restaurantId={RESTAURANT_ID}
        menu={menuNoOverride}
        favorites={[menuNoOverride[0]]}
        categoryColors={{}}
        fastOrderMode="both"
        presetCharges={[]}
        offers={[]}
        target={target}
        onPunched={onPunched}
        onBack={vi.fn()}
        onHold={vi.fn()}
      />
    );
    fireEvent.click(screen.getByText('Tea'));
    fireEvent.click(screen.getByRole('button', { name: /punch/i }));
    await waitFor(() => expect(axios.post).toHaveBeenCalled());
    const payload = axios.post.mock.calls[axios.post.mock.calls.length - 1][1];
    const line = payload.items.find((i) => i.menuItemId === 'm3');
    // offerPrice 120 > base 100, so base price 100 should be used
    expect(line.price).toBe(100);
  });
});

describe('OrderScreen — offerPrice over AC/non-AC variant pricing', () => {
  beforeEach(() => axios.post.mockClear());

  it('on an AC spot, offerPrice (160) is used instead of AC variant (230) when lower', async () => {
    const onPunched = vi.fn();
    render(
      <OrderScreen
        restaurantId={RESTAURANT_ID}
        menu={menuWithVariantsAndOffer}
        favorites={[menuWithVariantsAndOffer[0]]}
        categoryColors={{}}
        fastOrderMode="both"
        presetCharges={[]}
        offers={[]}
        target={{ tableId: 't1', label: 'AC Spot', isAc: true }}
        onPunched={onPunched}
        onBack={vi.fn()}
        onHold={vi.fn()}
      />
    );
    // offerPrice 160 is shown
    expect(screen.getAllByText('₹160').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByText('Latte'));
    fireEvent.click(screen.getByRole('button', { name: /punch/i }));

    await waitFor(() => expect(axios.post).toHaveBeenCalled());
    const payload = axios.post.mock.calls[axios.post.mock.calls.length - 1][1];
    const line = payload.items.find((i) => i.menuItemId === 'mz');
    expect(line.price).toBe(160); // offerPrice wins over AC variant 230
  });

  it('on a non-AC spot, offerPrice (160) is used instead of non-AC variant (200) when lower', async () => {
    const onPunched = vi.fn();
    render(
      <OrderScreen
        restaurantId={RESTAURANT_ID}
        menu={menuWithVariantsAndOffer}
        favorites={[menuWithVariantsAndOffer[0]]}
        categoryColors={{}}
        fastOrderMode="both"
        presetCharges={[]}
        offers={[]}
        target={{ tableId: 't1', label: 'Non-AC Spot', isAc: false }}
        onPunched={onPunched}
        onBack={vi.fn()}
        onHold={vi.fn()}
      />
    );
    expect(screen.getAllByText('₹160').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByText('Latte'));
    fireEvent.click(screen.getByRole('button', { name: /punch/i }));

    await waitFor(() => expect(axios.post).toHaveBeenCalled());
    const payload = axios.post.mock.calls[axios.post.mock.calls.length - 1][1];
    const line = payload.items.find((i) => i.menuItemId === 'mz');
    expect(line.price).toBe(160);
  });
});
