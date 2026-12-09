// client/src/pages/owner/spotmap/__tests__/offersRowProminentRow.test.jsx
// Originally tested the horizontal amber offers strip (Task 8).
// Task 2 replaced that strip with:
//   • Offers entry pinned at the top of the left rail (above Faves/All)
//   • A deal-cards work area when that entry is selected
// The pill/strip tests have been moved to offersRailTop.test.jsx.
// This file retains only the assertion that is still independently meaningful:
//   (1) The old offers-row strip is completely gone (always returns null)
//
// The narrow-mobile "no Offers chip" assertions that used to live here were
// pinning a bug, not a design decision: Task 2 gave the Offers entry to the
// desktop rail only, so the admin dashboard viewed on a phone had no way to
// reach it at all. Coverage for the mobile chip (hidden at 0 offers, badge
// count, opens deal-cards) now lives in offersRailTop.test.jsx alongside the
// rail's own coverage.

import { render } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';

vi.mock('../../../../api/axiosInstance.js', () => ({
  default: { post: vi.fn(() => Promise.resolve({ data: { _id: 'ord1', tokenNumber: 5 } })) },
}));
vi.mock('qrcode.react', () => ({
  QRCodeSVG: ({ value }) => <svg data-testid="upi-qr" data-value={value} />,
}));

import OrderScreen from '../OrderScreen.jsx';

const RESTAURANT_ID = 'r1';
const menu = [
  { _id: 'm1', name: 'Espresso', price: 120, category: 'Coffee', isVeg: true, isAvailable: true },
  { _id: 'm2', name: 'Sandwich', price: 200, category: 'Food', isVeg: true, isAvailable: true },
];
const favorites = [menu[0]];
const target = { tableId: 't1', label: 'Spot 5' };

const past = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
const future = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

const pctOffer = {
  _id: 'of1',
  label: '15% off',
  type: 'percentage',
  value: 15,
  isActive: true,
  startAt: past,
  endAt: future,
};

function renderOS(overrides = {}) {
  return render(
    <OrderScreen
      restaurantId={RESTAURANT_ID}
      menu={menu}
      favorites={favorites}
      categoryColors={{}}
      fastOrderMode="both"
      presetCharges={[]}
      discounts={[]}
      offers={[]}
      target={target}
      onPunched={vi.fn()}
      onBack={vi.fn()}
      onHold={vi.fn()}
      {...overrides}
    />
  );
}

describe('OrderScreen — Offers strip removed (Task 2 regression)', () => {
  // ── (1) Old horizontal offers strip is gone — always ─────────────────────
  it('does NOT render an offers-row element (the old strip was replaced by the rail entry)', () => {
    renderOS({ offers: [] });
    expect(document.querySelector('[data-testid="offers-row"]')).toBeNull();
  });

  it('does NOT render offers-row even when live offers are provided', () => {
    renderOS({ offers: [pctOffer] });
    expect(document.querySelector('[data-testid="offers-row"]')).toBeNull();
  });
});
