// OffersStrip — the menu-page deals rail (flags.offersOnMenu).
// A scan lands on the menu, so this is the only place a combo is discoverable
// before the customer has already, by luck, put one of its dishes in the cart.
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import OffersStrip from '../OffersStrip.jsx';

const BURGER = { _id: 'i1', name: 'Burger', price: 70, category: 'Food', isAvailable: true };
const FRIES = { _id: 'i2', name: 'Fries', price: 90, category: 'Food', isAvailable: true };

const comboCard = {
  id: 'o1',
  kind: 'combo',
  label: 'Burger + Fries',
  price: 200,
  wasPrice: 250,
  savings: 50,
  available: true,
  items: [
    { menuItemId: 'i1', name: 'Burger', qty: 1 },
    { menuItemId: 'i2', name: 'Fries', qty: 2 },
  ],
};

const dealCard = {
  id: 'o2:i1',
  kind: 'deal',
  label: 'Burger',
  offerLabel: 'Happy hour',
  price: 49,
  wasPrice: 70,
  savings: 21,
  available: true,
  items: [{ menuItemId: 'i1', name: 'Burger', qty: 1 }],
};

const codeCard = {
  id: 'o3',
  kind: 'code',
  label: '10% off',
  offerType: 'percentage',
  value: 10,
  code: 'TEN',
  minOrderAmount: 500,
  available: true,
  items: [],
};

function renderStrip(props) {
  const defaults = {
    offers: [],
    menuItems: [BURGER, FRIES],
    getEffectivePrice: (item) => item.price,
    onAddOffer: vi.fn(),
    onApplyCode: vi.fn(),
  };
  return render(<OffersStrip {...defaults} {...props} />);
}

describe('OffersStrip', () => {
  it('renders nothing when there are no offers', () => {
    const { container } = renderStrip({ offers: [] });
    expect(container.querySelector('[data-testid="offers-strip"]')).toBeNull();
  });

  it('shows a combo with its price, struck-through was-price and saving', () => {
    const { container } = renderStrip({ offers: [comboCard] });
    expect(screen.getByText('Burger + Fries')).toBeTruthy();
    expect(screen.getByText('₹200')).toBeTruthy();
    const struck = container.querySelector('.line-through');
    expect(struck.textContent).toContain('250');
    expect(screen.getByText(/save ₹50/i)).toBeTruthy();
  });

  it('lists what is inside the combo so the customer knows what they are adding', () => {
    renderStrip({ offers: [comboCard] });
    expect(screen.getByText(/Burger.*Fries × 2|Burger × 1.*Fries × 2/)).toBeTruthy();
  });

  it('adds the whole combo in one tap', () => {
    const onAddOffer = vi.fn();
    renderStrip({ offers: [comboCard], onAddOffer });
    fireEvent.click(screen.getByRole('button', { name: /add .*Burger \+ Fries/i }));
    expect(onAddOffer).toHaveBeenCalledTimes(1);
    expect(onAddOffer.mock.calls[0][0]).toMatchObject({ id: 'o1', kind: 'combo' });
  });

  it('adds the dish behind a happy-hour deal', () => {
    const onAddOffer = vi.fn();
    renderStrip({ offers: [dealCard], onAddOffer });
    fireEvent.click(screen.getByRole('button', { name: /add .*Burger/i }));
    expect(onAddOffer.mock.calls[0][0]).toMatchObject({ id: 'o2:i1', kind: 'deal' });
  });

  it('applies a promo code rather than adding anything to the cart', () => {
    const onApplyCode = vi.fn();
    const onAddOffer = vi.fn();
    renderStrip({ offers: [codeCard], onApplyCode, onAddOffer });
    fireEvent.click(screen.getByRole('button', { name: /apply/i }));
    expect(onApplyCode).toHaveBeenCalledTimes(1);
    expect(onApplyCode.mock.calls[0][0]).toMatchObject({ code: 'TEN' });
    expect(onAddOffer).not.toHaveBeenCalled();
  });

  it('shows the minimum spend on a code card', () => {
    renderStrip({ offers: [codeCard] });
    expect(screen.getByText(/min ₹500/i)).toBeTruthy();
  });

  it('disables a card whose dish is unavailable', () => {
    const onAddOffer = vi.fn();
    renderStrip({ offers: [{ ...comboCard, available: false }], onAddOffer });
    const btn = screen.getByRole('button', { name: /add .*Burger \+ Fries/i });
    expect(btn.disabled).toBe(true);
    fireEvent.click(btn);
    expect(onAddOffer).not.toHaveBeenCalled();
  });

  it('quotes the saving the cart will actually show, not the server fallback', () => {
    // getEffectivePrice is the same function that sets the cart line price. When
    // every item resolves locally (zone pricing, variants) the strip must trust it
    // over the server's zone-agnostic figure, or it advertises a saving that the
    // bill will not deliver.
    renderStrip({ offers: [comboCard], getEffectivePrice: () => 100 });
    // 100×1 + 100×2 = 300, combo price 200
    expect(screen.getByText(/save ₹100/i)).toBeTruthy();
  });

  it('falls back to the server figure when an item is missing from the menu payload', () => {
    renderStrip({ offers: [comboCard], menuItems: [BURGER] }); // Fries absent
    expect(screen.getByText(/save ₹50/i)).toBeTruthy();
  });

  it('uses no emoji characters', () => {
    const { container } = renderStrip({ offers: [comboCard, dealCard, codeCard] });
    expect(container.textContent).not.toMatch(/\p{Extended_Pictographic}/u);
  });
});
