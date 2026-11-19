import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import CartScreen from '../screens/CartScreen.jsx';
import { kioskBillTotals, kioskPresetCharges } from '../kioskTotals.js';

// Mirrors server/src/utils/presetCharges.js + computeBill: a kiosk order's total
// must equal what the server stores (createOrder.kioskPresetCharges.test.js).
const PACKAGING = { name: 'Packaging', type: 'percent', value: 10, autoApplyTo: 'takeaway' };

describe('kioskPresetCharges', () => {
  it('takeaway gets takeaway + all presets; eat-here gets dine_in + all', () => {
    const auto = [PACKAGING, { name: 'Cup', type: 'flat', value: 5, autoApplyTo: 'all' }, { name: 'Service', type: 'flat', value: 15, autoApplyTo: 'dine_in' }];
    expect(kioskPresetCharges(auto, true, 200)).toEqual([{ name: 'Packaging', amount: 20 }, { name: 'Cup', amount: 5 }]);
    expect(kioskPresetCharges(auto, false, 200)).toEqual([{ name: 'Cup', amount: 5 }, { name: 'Service', amount: 15 }]);
  });

  it('percent rounds to paise like the server', () => {
    expect(kioskPresetCharges([PACKAGING], true, 333)).toEqual([{ name: 'Packaging', amount: 33.3 }]);
  });

  it('slab presets pick the amount by subtotal, like the server (utils/presetCharges.js)', () => {
    const slabs = [{ upTo: 100, amount: 10 }, { upTo: 150, amount: 15 }, { upTo: 2000, amount: 100 }];
    const auto = [{ name: 'Packaging', type: 'slab', value: 0, slabs, autoApplyTo: 'takeaway' }];
    expect(kioskPresetCharges(auto, true, 100)).toEqual([{ name: 'Packaging', amount: 10 }]);
    expect(kioskPresetCharges(auto, true, 101)).toEqual([{ name: 'Packaging', amount: 15 }]);
    expect(kioskPresetCharges(auto, true, 3000)).toEqual([{ name: 'Packaging', amount: 100 }]);
    expect(kioskPresetCharges(auto, false, 120)).toEqual([]);
  });

  it('nothing configured → no charges', () => {
    expect(kioskPresetCharges(undefined, true, 200)).toEqual([]);
  });
});

describe('kioskBillTotals with charges', () => {
  it('charges are taxed and rounded with the items — 200 + 20 at 5% = 231', () => {
    const t = kioskBillTotals({ subtotal: 200, gstRatePercent: 5, charges: [{ name: 'Packaging', amount: 20 }] });
    expect(t.grandTotal).toBe(231);
    expect(t.chargesTotal).toBe(20);
  });

  it('a loyalty redeem comes off the items, not the charge', () => {
    // (200 − 50) + 20 = 170, no GST
    expect(kioskBillTotals({ subtotal: 200, redeemAmount: 50, charges: [{ name: 'Packaging', amount: 20 }] }).grandTotal).toBe(170);
  });

  it('no charges → unchanged', () => {
    expect(kioskBillTotals({ subtotal: 200, gstRatePercent: 5 }).grandTotal).toBe(210);
  });
});

describe('CartScreen shows preset charges', () => {
  const base = {
    restaurant: { name: 'Cafe' },
    cart: { items: [{ lineId: 'l1', itemId: 'm1', name: 'Latte', price: 200, qty: 1 }], count: 1, total: 200 },
    onQty: () => {}, onRemove: () => {}, onAddMore: () => {}, onCheckout: () => {}, onBack: () => {},
    onLineNote: () => {}, onOrderNote: () => {}, tip: 0, onTip: () => {}, gstRatePercent: 5,
  };

  it('each charge is its own line and the total includes it', () => {
    render(<CartScreen {...base} charges={[{ name: 'Packaging', amount: 20 }]} />);
    expect(screen.getByTestId('kiosk-cart-charge-Packaging')).toHaveTextContent('20');
    expect(screen.getByTestId('kiosk-cart-total')).toHaveTextContent('231');
  });

  it('no charges → no charge line, total as before', () => {
    render(<CartScreen {...base} />);
    expect(screen.queryByTestId('kiosk-cart-charge-Packaging')).toBeNull();
    expect(screen.getByTestId('kiosk-cart-total')).toHaveTextContent('210');
  });
});
