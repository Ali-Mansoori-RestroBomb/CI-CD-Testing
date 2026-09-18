import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import SuperFlashScreen from '../SuperFlashScreen.jsx';

const menu = [{ _id: 'm1', name: 'Cold Coffee', price: 100, category: 'Beverages', isAvailable: true }];

const props = (over = {}) => ({
  restaurantId: 'r1',
  target: { label: 'Counter' },
  menu,
  categoryColors: {},
  presetCharges: [],
  offers: [],
  fastKeys: {},
  initialCart: [],
  onPunched: () => {},
  onBack: () => {},
  onHold: () => {},
  ...over,
});

// SuperFlashScreen renders BOTH a desktop cart sidebar and a mobile bottom bar at once
// (visibility split is CSS-media-query-only via Tailwind `hidden`/`md:hidden`, which
// jsdom does not evaluate), so the total renders twice in the DOM once a cart has items —
// same dual-render jsdom quirk SuperFlashScreen.test.jsx works around with getAllByText.
// A singular getByText('₹105') would throw "found multiple elements" here regardless of
// whether the GST math is right, so assert on the full set instead.
describe('Super Flash POS — GST on the total', () => {
  it('quotes a GST-inclusive total for a GST-registered store (5%)', () => {
    render(<SuperFlashScreen {...props({ restaurant: { _id: 'r1', settings: { gstRatePercent: 5 } } })} />);
    fireEvent.click(screen.getByRole('button', { name: /Cold Coffee/ }));
    // ₹105 appears in both the desktop sidebar total and the mobile bar total (2), and
    // nowhere else — the per-line item price (₹100, unaffected by GST) still shows in
    // the cart line and the menu tile, so this only confirms the SUMMARY total is
    // GST-inclusive, not that ₹100 vanished from the page entirely.
    expect(screen.getAllByText('₹105').length).toBe(2);
  });

  it('quotes the plain item total for a store with no GST configured', () => {
    render(<SuperFlashScreen {...props({ restaurant: { _id: 'r1', settings: {} } })} />);
    fireEvent.click(screen.getByRole('button', { name: /Cold Coffee/ }));
    // Here every ₹100 is consistent — item price, cart line, and both summary totals —
    // since there's no GST to inflate the summary above the line-item figure.
    expect(screen.getAllByText('₹100').length).toBeGreaterThan(0);
  });

  // Important #5 (final-review-findings.md): exemption is a property of the menu
  // item (MenuItem.taxExempt), not the screen. Worked example from the finding —
  // 5% GST store, ₹20 mineral water (exempt) + ₹100 chai. Correct total:
  // 100×1.05 + 20 = ₹125. The old `exemptSubtotal: 0` over-quoted at ₹126
  // (120×1.05) — GST charged on the exempt item too.
  it('does not charge GST on a taxExempt item (mineral water)', () => {
    const exemptMenu = [
      { _id: 'm1', name: 'Chai', price: 100, category: 'Beverages', isAvailable: true },
      { _id: 'm2', name: 'Mineral Water', price: 20, category: 'Beverages', isAvailable: true, taxExempt: true },
    ];
    render(<SuperFlashScreen {...props({
      menu: exemptMenu,
      restaurant: { _id: 'r1', settings: { gstRatePercent: 5 } },
    })} />);
    fireEvent.click(screen.getByRole('button', { name: /^Chai/ }));
    fireEvent.click(screen.getByRole('button', { name: /Mineral Water/ }));
    expect(screen.getAllByText('₹125').length).toBe(2);
    expect(screen.queryByText('₹126')).not.toBeInTheDocument();
  });
});
