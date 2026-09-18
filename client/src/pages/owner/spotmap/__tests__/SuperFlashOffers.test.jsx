// client/src/pages/owner/spotmap/__tests__/SuperFlashOffers.test.jsx
//
// TDD: Task 7 — Super Flash POS auto-applies price-override + combo offers,
// using the SAME mechanisms OrderScreen.jsx already relies on — no new offer
// logic invented:
//
//   - price_override offers are baked into MenuItem.offerPrice SERVER-SIDE
//     (server/src/controllers/menu.controller.js#listItems calls
//     getActivePriceOverrides and attaches `offerPrice` to each item before it
//     ever reaches the client). OrderScreen never re-evaluates price_override
//     offers client-side — its effectivePrice()/baseDisplayPrice() helpers
//     (OrderScreen.jsx:426-436) just read item.offerPrice directly, and
//     evaluateOffers() itself documents this (offerEligibility.js:98-105:
//     "price_override offers are applied AUTOMATICALLY per item... there is no
//     session-level discount to apply"). The existing OrderScreen coverage for
//     this exact contract is offerPrice.test.jsx — this test's price-override
//     fixture mirrors that file's `menuWithOffer` shape (item.offerPrice) rather
//     than inventing an `offers` array entry evaluateOffers was never meant to
//     produce a price from.
//
//   - combos are auto-detected + auto-stacked via resolveAutoCombos, mirroring
//     OrderScreen.jsx:869-880 exactly. Fixture copied from
//     orderScreenOffers.test.jsx's real `comboOfferArr` (1x Espresso ₹120 →
//     combo ₹100 = −₹20).
import { render, screen, fireEvent, within } from '@testing-library/react';
import { describe, it, expect } from 'vitest';

import SuperFlashScreen from '../SuperFlashScreen.jsx';

const menuWithOffer = [
  { _id: 'm1', name: 'Cold Coffee', price: 120, category: 'Beverages', isAvailable: true, offerPrice: 90 },
];

const pastDate = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
const futureDate = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

// Same fixture as OrderScreen's own combo coverage (orderScreenOffers.test.jsx):
// 1x Espresso (₹120) combos down to ₹100 → ₹20 discount.
const comboMenu = [
  { _id: 'm1', name: 'Espresso', price: 120, category: 'Coffee', isAvailable: true },
];
const comboOfferArr = [
  {
    _id: 'oc',
    label: 'Combo deal',
    type: 'combo',
    comboItems: [{ itemId: 'm1', qty: 1, name: 'Espresso' }],
    comboPrice: 100,
    isActive: true,
    startAt: pastDate,
    endAt: futureDate,
  },
];

const props = (over = {}) => ({
  restaurantId: 'r1',
  target: { label: 'Counter' },
  menu: menuWithOffer,
  categoryColors: {},
  presetCharges: [],
  offers: [],
  restaurant: { _id: 'r1', settings: {} },
  fastKeys: {},
  initialCart: [],
  onPunched: () => {},
  onBack: () => {},
  onHold: () => {},
  ...over,
});

describe('Super Flash POS — auto-apply offers', () => {
  it('shows the dropped price on the card for an active price-override offer', () => {
    render(<SuperFlashScreen {...props()} />);
    expect(screen.getByText('₹90')).toBeInTheDocument(); // effective
    expect(screen.getByText('₹120')).toBeInTheDocument(); // struck-through base
  });

  it('adding the item prices the cart at the overridden price, not the base price', () => {
    render(<SuperFlashScreen {...props()} />);
    fireEvent.click(screen.getByRole('button', { name: /Cold Coffee/ }));
    // Card price + the running cart total both now read ₹90, never ₹120.
    // (₹120 still appears once — struck through on the card, per the display test above.)
    expect(screen.getAllByText('₹90').length).toBeGreaterThan(1);
  });

  it('auto-stacks a live combo into the total with no offer-selection UI', () => {
    render(<SuperFlashScreen {...props({ menu: comboMenu, offers: comboOfferArr })} />);
    fireEvent.click(screen.getByRole('button', { name: /Espresso/ }));
    // 1 Espresso @ ₹120 combos down to ₹100 (no charges) → running total ₹100.
    expect(screen.getAllByText('₹100').length).toBeGreaterThan(0);
  });

  it('passes appliedCombos + the already-discounted total through to SettleSheet', () => {
    render(<SuperFlashScreen {...props({ menu: comboMenu, offers: comboOfferArr })} />);
    fireEvent.click(screen.getByRole('button', { name: /Espresso/ }));
    fireEvent.click(screen.getAllByRole('button', { name: /^pay$/i })[0]);
    const dialog = screen.getByRole('dialog');
    // "Combo deal" appears twice inside the sheet: once in SettleSheet's own offers
    // list (unrelated — it independently evaluates the `offers` prop we forward
    // unchanged) and once as the appliedCombos transparency line this task wires up
    // (SettleSheet.jsx:1316-1321) — assert on that specific −₹20 discount line so the
    // test actually proves appliedCombos reached SettleSheet, not just that the offer
    // label is shown somewhere.
    expect(within(dialog).getByText('−₹20')).toBeInTheDocument();
  });
});
