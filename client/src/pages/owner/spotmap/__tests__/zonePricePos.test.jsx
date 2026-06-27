// client/src/pages/owner/spotmap/__tests__/zonePricePos.test.jsx
// TDD Task 5: Fast POS shows zone-resolved prices via resolveZonePrice.
// These tests FAIL before the implementation in OrderScreen.jsx / ItemPickerSheet.jsx,
// then PASS after.
// Run: (from client/) npx vitest run src/pages/owner/spotmap/__tests__/zonePricePos.test.jsx

import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../../api/axiosInstance.js', () => ({
  default: { post: vi.fn(() => Promise.resolve({ data: { _id: 'ord1', tokenNumber: 3 } })) },
}));
vi.mock('qrcode.react', () => ({
  QRCodeSVG: ({ value }) => <svg data-testid="upi-qr" data-value={value} />,
}));

import axios from '../../../../api/axiosInstance.js';
import OrderScreen from '../OrderScreen.jsx';

const RID = 'r1';

// ── New-model items (subject of Task 5) ─────────────────────────────────────

/** Explicit per-size zone item: sm→base 150/AC 180, lg→base 200/AC 240 */
const EXPL_SIZE = {
  _id: 'es1',
  name: 'Frappuccino',
  price: 150,
  category: 'Coffee',
  isVeg: true,
  isAvailable: true,
  zonePricingMode: 'explicit',
  priceVariants: [
    { key: 'sm', label: 'Small', price: 150, zonePrices: [{ zone: 'ac', price: 180 }] },
    { key: 'lg', label: 'Large', price: 200, zonePrices: [{ zone: 'ac', price: 240 }] },
  ],
};

/** Explicit no-size zone item: base 50, AC 65 (item-level zonePrices) */
const EXPL_NOSIZE = {
  _id: 'en1',
  name: 'Vada Pav',
  price: 50,
  category: 'Snacks',
  isVeg: true,
  isAvailable: true,
  zonePricingMode: 'explicit',
  zonePrices: [{ zone: 'ac', price: 65 }],
};

/** Inherit item: base 40; with global +10% AC markup → AC price 44 */
const INHERIT = {
  _id: 'ih1',
  name: 'Masala Tea',
  price: 40,
  category: 'Beverages',
  isVeg: true,
  isAvailable: true,
  zonePricingMode: 'inherit',
};

const AC_SPOT = { tableId: 't1', label: 'AC Table', isAc: true };

const RESTAURANT_MARKUP = {
  settings: { zonePricing: { ac: { type: 'percent', value: 10 } } },
};

function renderOS(items, spot, extra = {}) {
  return render(
    <OrderScreen
      restaurantId={RID}
      menu={items}
      favorites={items}   // expose via default "favorites" view — no tab click needed
      categoryColors={{}}
      fastOrderMode="both"
      presetCharges={[]}
      offers={[]}
      target={spot}
      onPunched={vi.fn()}
      onBack={vi.fn()}
      onHold={vi.fn()}
      {...extra}
    />
  );
}

async function punchedItems() {
  await waitFor(() => expect(axios.post).toHaveBeenCalled());
  const calls = axios.post.mock.calls;
  return calls[calls.length - 1][1].items;
}

describe('Fast POS — zone×size prices via resolveZonePrice (Task 5 TDD)', () => {
  beforeEach(() => axios.post.mockClear());

  // ── Card display ─────────────────────────────────────────────────────────

  it('AC spot: explicit size item shows first-variant AC price on card (₹180, not ₹150)', () => {
    renderOS([EXPL_SIZE], AC_SPOT);
    // Before impl: effectivePrice returns base 150 (no 'ac' key in pv) → card shows ₹150, not ₹180
    expect(screen.queryByText('₹180')).not.toBeNull();
    expect(screen.queryByText('₹150')).toBeNull();
  });

  it('AC spot: explicit no-size zone item shows AC price on card (₹65, not ₹50)', () => {
    renderOS([EXPL_NOSIZE], AC_SPOT);
    // Before impl: effectivePrice pv.length=0 → returns item.price=50
    expect(screen.queryByText('₹65')).not.toBeNull();
    expect(screen.queryByText('₹50')).toBeNull();
  });

  it('AC spot: inherit item with global +10% markup shows ₹44 on card', () => {
    renderOS([INHERIT], AC_SPOT, { restaurant: RESTAURANT_MARKUP });
    // Before impl: effectivePrice pv.length=0 → returns item.price=40 (no markup applied)
    expect(screen.queryByText('₹44')).not.toBeNull();
    expect(screen.queryByText('₹40')).toBeNull();
  });

  // ── Picker: per-size zone-resolved prices ─────────────────────────────────

  it('AC spot: picker shows zone-resolved price per size variant (₹180 / ₹240)', () => {
    renderOS([EXPL_SIZE], AC_SPOT);
    fireEvent.click(screen.getByText('Frappuccino'));
    const dialog = screen.getByRole('dialog');
    // Before impl: picker shows v.price (₹150 / ₹200), not zone-resolved (₹180 / ₹240).
    // Use queryAllByText because ₹180 appears in: variant pill, footer total, and Add button.
    expect(within(dialog).queryAllByText('₹180').length).toBeGreaterThan(0);
    expect(within(dialog).queryAllByText('₹240').length).toBeGreaterThan(0);
    expect(within(dialog).queryAllByText('₹150').length).toBe(0);
    expect(within(dialog).queryAllByText('₹200').length).toBe(0);
  });

  // ── No-size zone item: no picker popup ───────────────────────────────────

  it('AC spot: no-size explicit zone item taps directly into cart — no dialog', () => {
    renderOS([EXPL_NOSIZE], AC_SPOT);
    fireEvent.click(screen.getByText('Vada Pav'));
    // No modifierGroups + no priceVariants → needsPicker=false → no dialog
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  // ── Cart line price ───────────────────────────────────────────────────────

  it('AC spot: no-size zone item punched at AC price (₹65 not ₹50)', async () => {
    renderOS([EXPL_NOSIZE], AC_SPOT);
    fireEvent.click(screen.getByText('Vada Pav'));
    fireEvent.click(screen.getByRole('button', { name: /punch order/i }));
    const items = await punchedItems();
    expect(items).toContainEqual(expect.objectContaining({ menuItemId: 'en1', price: 65 }));
  });

  it('AC spot: size variant picked at zone AC price (₹180 small, variantKey sm)', async () => {
    renderOS([EXPL_SIZE], AC_SPOT);
    fireEvent.click(screen.getByText('Frappuccino'));
    const dialog = screen.getByRole('dialog');
    // Small button is already pre-selected (first variant); click it to be explicit
    fireEvent.click(within(dialog).getByRole('button', { name: /^small/i }));
    fireEvent.click(within(dialog).getByRole('button', { name: /^add/i }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: /punch order/i }));
    const items = await punchedItems();
    expect(items).toContainEqual(
      expect.objectContaining({ menuItemId: 'es1', price: 180, variantKey: 'sm' })
    );
  });
});
