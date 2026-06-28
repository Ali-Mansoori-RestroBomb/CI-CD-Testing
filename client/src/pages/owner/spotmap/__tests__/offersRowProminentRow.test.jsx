// client/src/pages/owner/spotmap/__tests__/offersRowProminentRow.test.jsx
// Originally tested the horizontal amber offers strip (Task 8).
// Task 2 replaced that strip with:
//   • Offers entry pinned at the top of the left rail (above Faves/All)
//   • A deal-cards work area when that entry is selected
// The pill/strip tests have been moved to offersRailTop.test.jsx.
// This file retains only the assertions that are still independently meaningful:
//   (1) The old offers-row strip is completely gone (always returns null)
//   (7) The narrow mobile category bar still has no "Offers" chip
//   (8) Same assertion when offers is empty

import { render, screen } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { within } from '@testing-library/react';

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

  // ── (7) Narrow mobile category bar has no "Offers" chip ─────────────────
  it('does NOT have an "Offers" chip in the narrow mobile category bar', () => {
    renderOS({ offers: [pctOffer] });
    const categoryBar = screen.getByRole('list', { name: /categories/i });
    const chips = within(categoryBar).queryAllByRole('listitem');
    const offerChip = chips.find((el) => el.textContent.trim() === 'Offers');
    expect(offerChip).toBeUndefined();
  });

  // ── (8) Same check when offers is empty ─────────────────────────────────
  it('category bar has no Offers chip when no offers provided', () => {
    renderOS({ offers: [] });
    const categoryBar = screen.getByRole('list', { name: /categories/i });
    expect(within(categoryBar).queryByText('Offers')).toBeNull();
  });
});
