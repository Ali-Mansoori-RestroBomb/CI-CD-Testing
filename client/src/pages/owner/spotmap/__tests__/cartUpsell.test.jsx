// client/src/pages/owner/spotmap/__tests__/cartUpsell.test.jsx
// TDD: counter upsell strip in the cart.
// Must fail before implementation, pass after.

// ── mocks (before any imports that could initialise the real modules) ──────
vi.mock('../../../../api/upsell.js', () => ({
  getUpsellPairings: vi.fn(),
  trackUpsell: vi.fn(),
}));

vi.mock('../../../../api/axiosInstance.js', () => ({
  default: {
    post: vi.fn(() => Promise.resolve({ data: { _id: 'ord1', tokenNumber: 3 } })),
    get: vi.fn(() => Promise.resolve({ data: [] })),
  },
}));

vi.mock('qrcode.react', () => ({
  QRCodeSVG: () => <svg data-testid="upi-qr" />,
}));

import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { getUpsellPairings, trackUpsell } from '../../../../api/upsell.js';
import OrderScreen from '../OrderScreen.jsx';

// ── fixtures ────────────────────────────────────────────────────────────────
const RESTAURANT_ID = 'r1';

const menu = [
  { _id: 'm1', name: 'Cappuccino', price: 180, category: 'Coffee', isVeg: true },
  { _id: 'm2', name: 'Burger', price: 250, category: 'Food', isVeg: false },
];
const favorites = [menu[0]];

/** growth tier has upsell: true per client/src/config/plans.js; Settings → Upsell main switch on */
const restaurantUpsellOn = {
  plan: { tier: 'growth', isActive: true },
  settings: { upsell: { enabled: true } },
};

/** starter tier has upsell: false */
const restaurantUpsellOff = {
  plan: { tier: 'starter', isActive: true },
  settings: {},
};

const pairings = [
  { menuItemId: 'p1', name: 'Croissant', price: 120 },
  { menuItemId: 'p2', name: 'Brownie', price: 95 },
];

function renderOS(overrides = {}) {
  return render(
    <OrderScreen
      restaurantId={RESTAURANT_ID}
      menu={menu}
      favorites={favorites}
      categoryColors={{}}
      fastOrderMode="both"
      presetCharges={[]}
      offers={[]}
      target={{ tableId: 't1', label: 'T1' }}
      onPunched={vi.fn()}
      onBack={vi.fn()}
      onHold={vi.fn()}
      restaurant={restaurantUpsellOn}
      {...overrides}
    />
  );
}

// ── helpers ──────────────────────────────────────────────────────────────────
/** Find the desktop upsell strip (sidebar version). Mobile sheet uses upsell-strip-mobile. */
const getStrip = () => screen.getByTestId('upsell-strip-desktop');

// ── tests ────────────────────────────────────────────────────────────────────
describe('Cart upsell strip', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getUpsellPairings.mockResolvedValue(pairings);
  });

  // 1. Strip renders with up to 2 suggestions when cart is non-empty + feature on
  it('renders the "Suggest to customer" strip above the total with up to 2 suggestions', async () => {
    renderOS();
    // Add Cappuccino to cart (favorites view has it)
    fireEvent.click(screen.getByText('Cappuccino'));

    await waitFor(() => {
      expect(screen.getByTestId('upsell-strip-desktop')).toBeTruthy();
    });

    const strip = getStrip();
    expect(strip.textContent).toContain('Suggest to customer');
    expect(within(strip).getByText('Croissant')).toBeTruthy();
    expect(within(strip).getByText('Brownie')).toBeTruthy();
  });

  // 2. Each suggestion shows "+ ₹price"
  it('shows + ₹price for each suggestion', async () => {
    renderOS();
    fireEvent.click(screen.getByText('Cappuccino'));

    await waitFor(() => {
      const strip = getStrip();
      expect(within(strip).getByText('+ ₹120')).toBeTruthy();
      expect(within(strip).getByText('+ ₹95')).toBeTruthy();
    });
  });

  // 3. Tapping + adds the item to cart
  it('tapping + adds the suggested item to the cart', async () => {
    renderOS();
    fireEvent.click(screen.getByText('Cappuccino'));

    await waitFor(() => {
      expect(screen.getByTestId('upsell-strip-desktop')).toBeTruthy();
    });

    // Setup: after Croissant is added, new fetch returns only Brownie
    getUpsellPairings.mockResolvedValue([{ menuItemId: 'p2', name: 'Brownie', price: 95 }]);

    // Tap + on Croissant inside the first strip
    const strip = getStrip();
    fireEvent.click(within(strip).getByLabelText('Add Croissant'));

    // Croissant should appear in the cart sidebar lines
    await waitFor(() => {
      const sidebar = screen.getByTestId('cart-sidebar');
      expect(within(sidebar).getByText('Croissant')).toBeTruthy();
    });
  });

  // Regression: the POS sent impression/conversion, which the server refuses
  // (shown|accepted|dismissed), so no POS upsell ever reached analytics.
  it('tracks with event types the server accepts — shown on display, accepted on add', async () => {
    renderOS();
    fireEvent.click(screen.getByText('Cappuccino'));
    await waitFor(() => expect(screen.getByTestId('upsell-strip-desktop')).toBeTruthy());
    await waitFor(() => expect(trackUpsell).toHaveBeenCalled());
    fireEvent.click(within(getStrip()).getByLabelText('Add Croissant'));
    const types = trackUpsell.mock.calls.map(([, payload]) => payload.type);
    expect(types).toContain('shown');
    expect(types).toContain('accepted');
    for (const t of types) expect(['shown', 'accepted', 'dismissed']).toContain(t);
  });

  // 4. Item already in the cart is excluded from suggestions
  it('excludes items already in the cart from the suggestion list', async () => {
    // m1 ('Cappuccino' with _id 'm1') will be in the cart;
    // pairing returns menuItemId 'm1' (already in cart) + p2 (Brownie)
    getUpsellPairings.mockResolvedValue([
      { menuItemId: 'm1', name: 'Cappuccino', price: 180 }, // same id as cart item
      { menuItemId: 'p2', name: 'Brownie', price: 95 },
    ]);

    renderOS();
    fireEvent.click(screen.getByText('Cappuccino')); // adds m1

    await waitFor(() => {
      expect(screen.getByTestId('upsell-strip-desktop')).toBeTruthy();
    });

    const strip = getStrip();
    // Cappuccino (m1) is in cart → must not appear in strip
    expect(within(strip).queryByRole('button', { name: 'Add Cappuccino' })).toBeNull();
    // Brownie must be present
    expect(within(strip).getByText('Brownie')).toBeTruthy();
  });

  // 5. Strip is hidden when cart is empty
  it('does not render the strip when the cart is empty', () => {
    renderOS();
    // No items added — strip should be absent
    expect(screen.queryByTestId('upsell-strip-desktop')).toBeNull();
  });

  // 6. Strip is hidden when the API returns no suggestions
  it('does not render the strip when the API returns no pairings', async () => {
    getUpsellPairings.mockResolvedValue([]);
    renderOS();
    fireEvent.click(screen.getByText('Cappuccino'));

    await waitFor(() => expect(getUpsellPairings).toHaveBeenCalled());
    // After fetch resolves with [], strip should be absent
    await waitFor(() => expect(screen.queryByTestId('upsell-strip')).toBeNull());
  });

  // 7. Strip is hidden when the upsell plan feature is off
  it('does not render the strip and does not call the API when the upsell feature is off', async () => {
    renderOS({ restaurant: restaurantUpsellOff });
    fireEvent.click(screen.getByText('Cappuccino'));

    // Give effects time to potentially fire
    await new Promise((r) => setTimeout(r, 20));

    expect(screen.queryByTestId('upsell-strip-desktop')).toBeNull();
    expect(getUpsellPairings).not.toHaveBeenCalled();
  });

  // 8. Settings → Upsell main switch off — the plan includes upsell, but the owner switched it off
  it('does not render the strip or call the API when the main upsell switch is off', async () => {
    renderOS({ restaurant: { plan: { tier: 'growth', isActive: true }, settings: { upsell: { enabled: false } } } });
    fireEvent.click(screen.getByText('Cappuccino'));
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByTestId('upsell-strip-desktop')).toBeNull();
    expect(getUpsellPairings).not.toHaveBeenCalled();
  });

  // 9. Main on, but this POS (Flash) switched off; Fast POS still on
  it('obeys its own place switch: off for Flash POS, still on for Fast POS', async () => {
    const r = { plan: { tier: 'growth', isActive: true }, settings: { upsell: { enabled: true, surfaces: { flashPos: false } } } };
    const { unmount } = renderOS({ restaurant: r, upsellSurface: 'flashPos' });
    fireEvent.click(screen.getByText('Cappuccino'));
    await new Promise((r2) => setTimeout(r2, 20));
    expect(screen.queryByTestId('upsell-strip-desktop')).toBeNull();
    expect(getUpsellPairings).not.toHaveBeenCalled();
    unmount();

    renderOS({ restaurant: r, upsellSurface: 'fastPos' });
    fireEvent.click(screen.getByText('Cappuccino'));
    await waitFor(() => expect(screen.getByTestId('upsell-strip-desktop')).toBeTruthy());
    expect(getUpsellPairings).toHaveBeenCalledWith(RESTAURANT_ID, 'm1', 'fastPos');
  });
});
