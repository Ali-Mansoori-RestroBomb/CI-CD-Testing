// client/src/pages/owner/spotmap/__tests__/offersRowProminentRow.test.jsx
// TDD: Task 8 — prominent offers row above category bar (Part D)
//
// Verifies:
//  1. Offers row renders ABOVE the category row (data-testid="offers-row")
//  2. One pill per live offer showing label + state text
//  3. Tapping a pill selects/applies it; tapping again clears
//  4. Combo pill: tapping adds combo items then selects
//  5. "% Offers" / 'offers' chip is GONE from the category row
//  6. Offers row hidden when no offers
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../../api/axiosInstance.js', () => ({
  default: { post: vi.fn(() => Promise.resolve({ data: { _id: 'ord1', tokenNumber: 5 } })) },
}));
vi.mock('qrcode.react', () => ({
  QRCodeSVG: ({ value }) => <svg data-testid="upi-qr" data-value={value} />,
}));

import axios from '../../../../api/axiosInstance.js';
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

const comboOffer = {
  _id: 'oc',
  label: 'Combo deal',
  type: 'combo',
  comboItems: [{ itemId: 'm1', qty: 1, name: 'Espresso' }],
  comboPrice: 100,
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

describe('OrderScreen — Prominent Offers Row (Task 8)', () => {
  beforeEach(() => {
    axios.post.mockClear();
  });

  // ── (1) Offers row hidden when no offers ────────────────────────────────
  it('does NOT render offers-row when offers is empty', () => {
    renderOS({ offers: [] });
    expect(document.querySelector('[data-testid="offers-row"]')).toBeNull();
  });

  // ── (2) Offers row renders above the category row when there are live offers
  it('renders offers-row ABOVE the category bar when offers has entries', () => {
    renderOS({ offers: [pctOffer] });
    const offersRow = document.querySelector('[data-testid="offers-row"]');
    expect(offersRow).toBeTruthy();

    // "offers-row" must appear in the DOM BEFORE the category bar (role="list", aria-label="Categories")
    const categoryBar = screen.getByRole('list', { name: /categories/i });
    const allRows = Array.from(document.querySelectorAll('[data-testid="offers-row"], [aria-label="Categories"]'));
    const offerIdx = allRows.indexOf(offersRow);
    const catIdx = allRows.indexOf(categoryBar);
    expect(offerIdx).toBeLessThan(catIdx);
  });

  // ── (3) One pill per live offer with label ──────────────────────────────
  it('renders one pill per offer inside the offers row', () => {
    renderOS({ offers: [pctOffer] });
    const offersRow = document.querySelector('[data-testid="offers-row"]');
    expect(offersRow).toBeTruthy();
    // The pill should contain the offer label text
    expect(offersRow.textContent).toContain('15% off');
  });

  // ── (4) Eligible offer pill shows "Saves ₹X" ────────────────────────────
  it('eligible offer pill shows Saves rupee text after item added', () => {
    renderOS({ offers: [pctOffer] });
    // Add item so offer is eligible
    fireEvent.click(screen.getByText('Espresso'));

    const offersRow = document.querySelector('[data-testid="offers-row"]');
    // Should show savings (15% of 120 = 18)
    expect(offersRow.textContent).toContain('Saves ₹');
  });

  // ── (5) Tapping a pill selects it; cart hint shows ──────────────────────
  it('tapping an eligible pill selects it (shows cart hint)', () => {
    renderOS({ offers: [pctOffer] });
    fireEvent.click(screen.getByText('Espresso'));

    const offersRow = document.querySelector('[data-testid="offers-row"]');
    const pill = offersRow.querySelector('button');
    expect(pill).toBeTruthy();
    fireEvent.click(pill);

    const sidebar = document.querySelector('[data-testid="cart-sidebar"]');
    expect(sidebar.textContent).toContain('15% off');
  });

  // ── (6) Tapping selected pill clears selection ──────────────────────────
  it('tapping the selected pill a second time clears the selection', () => {
    renderOS({ offers: [pctOffer] });
    fireEvent.click(screen.getByText('Espresso'));

    const offersRow = document.querySelector('[data-testid="offers-row"]');
    const pill = offersRow.querySelector('button');
    fireEvent.click(pill); // select
    fireEvent.click(pill); // de-select

    const sidebar = document.querySelector('[data-testid="cart-sidebar"]');
    expect(sidebar.textContent).not.toContain('15% off');
  });

  // ── (7) 'Offers' category chip is GONE from category bar ────────────────
  it('does NOT have an "Offers" chip in the category bar', () => {
    renderOS({ offers: [pctOffer] });
    const categoryBar = screen.getByRole('list', { name: /categories/i });
    // There should be no listitem with text "Offers" inside the category bar
    const chips = within(categoryBar).queryAllByRole('listitem');
    const offerChip = chips.find((el) => el.textContent.trim() === 'Offers');
    expect(offerChip).toBeUndefined();
  });

  // ── (8) No 'offers' entry when offers is empty → category bar unchanged ─
  it('category bar has no Offers chip when no offers provided', () => {
    renderOS({ offers: [] });
    const categoryBar = screen.getByRole('list', { name: /categories/i });
    expect(within(categoryBar).queryByText('Offers')).toBeNull();
  });

  // ── (9) Combo pill: tapping adds combo items then selects ───────────────
  it('tapping a combo pill adds combo items and selects it', async () => {
    const onPunched = vi.fn();
    renderOS({ offers: [comboOffer], onPunched });

    const offersRow = document.querySelector('[data-testid="offers-row"]');
    expect(offersRow).toBeTruthy();
    // combo pill shows "Tap to build" or similar cue
    const comboPill = offersRow.querySelector('button');
    expect(comboPill).toBeTruthy();
    fireEvent.click(comboPill); // tapping adds Espresso × 1, selects combo

    // cart sidebar should show "Combo deal"
    const sidebar = document.querySelector('[data-testid="cart-sidebar"]');
    expect(sidebar.textContent).toContain('Combo deal');

    // punch and verify offerId in payload
    fireEvent.click(screen.getByRole('button', { name: /punch order/i }));
    await waitFor(() => expect(axios.post).toHaveBeenCalled());
    const payload = axios.post.mock.calls[0][1];
    expect(payload.offerId).toBe('oc');
    expect(payload.items.find((i) => i.menuItemId === 'm1')).toBeTruthy();
  });

  // ── (10) Combo pill: re-tapping de-selects WITHOUT re-adding items ──────
  it('re-tapping a selected combo pill de-selects without re-adding items', async () => {
    const onPunched = vi.fn();
    renderOS({ offers: [comboOffer], onPunched });

    const offersRow = document.querySelector('[data-testid="offers-row"]');
    const comboPill = offersRow.querySelector('button');
    fireEvent.click(comboPill); // select → adds Espresso × 1
    fireEvent.click(comboPill); // de-select → must NOT re-add Espresso

    // Punch to verify quantity
    fireEvent.click(screen.getByRole('button', { name: /punch order/i }));
    await waitFor(() => expect(axios.post).toHaveBeenCalled());
    const payload = axios.post.mock.calls[0][1];
    const line = payload.items.find((i) => i.menuItemId === 'm1');
    // should be 1, not 2
    expect(line?.quantity).toBe(1);
    // offerId NOT in payload because de-selected
    expect(payload.offerId).toBeUndefined();
  });

  // ── (11) Ineligible / inactive offer — pill renders but disabled ─────────
  it('inactive offer pill is disabled/dimmed and shows reason', () => {
    const inactiveOffer = {
      _id: 'of2', label: 'Expired deal', type: 'fixed', value: 50,
      isActive: false, startAt: past, endAt: future,
    };
    renderOS({ offers: [inactiveOffer] });
    const offersRow = document.querySelector('[data-testid="offers-row"]');
    expect(offersRow).toBeTruthy();
    // The pill text should include the offer label
    expect(offersRow.textContent).toContain('Expired deal');
    // The pill button should be disabled
    const pill = offersRow.querySelector('button');
    expect(pill).toBeTruthy();
    expect(pill.disabled).toBe(true);
  });
});
