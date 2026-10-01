import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../../api/axiosInstance.js', () => ({
  // get: SettleSheet's customer lookups (by-phone / search) run on counter bills too.
  default: { post: vi.fn(() => Promise.resolve({ data: { order: { _id: 'o1' } } })), get: vi.fn(() => Promise.resolve({ data: {} })) },
}));

import axios from '../../../../api/axiosInstance.js';
import SuperFlashScreen from '../SuperFlashScreen.jsx';

const menu = [
  { _id: 'm1', name: 'Cold Coffee', price: 120, category: 'Beverages', isAvailable: true },
  { _id: 'm2', name: 'Fries', price: 99, category: 'Snacks', isAvailable: true },
];

const props = (over = {}) => ({
  restaurantId: 'r1',
  target: { label: 'Counter' },
  menu,
  categoryColors: {},
  presetCharges: [],
  offers: [],
  restaurant: { _id: 'r1', settings: { fastPos: { captureCustomer: true } } },
  fastKeys: {},
  initialCart: [],
  onPunched: vi.fn(),
  onBack: vi.fn(),
  onHold: vi.fn(),
  ...over,
});

// SuperFlashScreen renders BOTH a desktop cart sidebar and a mobile bottom bar at once
// (visibility between them is CSS-media-query-only via Tailwind `hidden`/`md:hidden`,
// which jsdom does not evaluate) — so "empty cart" text and the "Pay" button each exist
// twice in the DOM once mounted. Queries below use getAllBy*/within to disambiguate
// rather than assuming a single match, matching the pattern OrderScreen's own tests use
// for its dual desktop/mobile cart layout.
describe('SuperFlashScreen', () => {
  beforeEach(() => vi.clearAllMocks());

  it('shows an empty-cart state and no Pay button with nothing punched yet', () => {
    render(<SuperFlashScreen {...props()} />);
    expect(screen.getAllByText(/cart empty/i).length).toBeGreaterThan(0);
    expect(screen.queryAllByRole('button', { name: /^pay$/i })).toHaveLength(0);
  });

  it('adding an item shows the running total and a Pay button, no "view cart" step', () => {
    render(<SuperFlashScreen {...props()} />);
    fireEvent.click(screen.getByRole('button', { name: /Cold Coffee/ }));
    expect(screen.getAllByText('₹120').length).toBeGreaterThan(0);
    expect(screen.getAllByRole('button', { name: /^pay$/i }).length).toBeGreaterThan(0);
  });

  it('tapping Pay opens SettleSheet with the cart as lineItems', () => {
    render(<SuperFlashScreen {...props()} />);
    fireEvent.click(screen.getByRole('button', { name: /Cold Coffee/ }));
    fireEvent.click(screen.getAllByRole('button', { name: /^pay$/i })[0]);
    // SettleSheet's own primary CTA carries the "Pay & punch" primaryLabel passed to it —
    // that's the real rendered text (SettleSheet has no "Confirm" button anywhere).
    expect(screen.getByText(/pay & punch/i)).toBeInTheDocument();
    const dialog = screen.getByRole('dialog');
    // The line-item span renders "{qty} × {name}" as sibling text nodes, so match by
    // substring rather than an exact "Cold Coffee" node.
    expect(within(dialog).getByText(/Cold Coffee/)).toBeInTheDocument(); // line item listed inside SettleSheet
  });

  // /pos's floating tab switcher needs to know when OUR settle sheet specifically
  // opens (not merely that this screen is mounted) to hide only during real
  // checkout — SpotMapPage wires this into a narrower signal than the old
  // "Super Flash POS active" flag, which never let the switcher show at all.
  it('reports settle-sheet open/close via onSettleOpenChange', () => {
    const onSettleOpenChange = vi.fn();
    render(<SuperFlashScreen {...props({ onSettleOpenChange })} />);
    expect(onSettleOpenChange).toHaveBeenLastCalledWith(false);
    fireEvent.click(screen.getByRole('button', { name: /Cold Coffee/ }));
    fireEvent.click(screen.getAllByRole('button', { name: /^pay$/i })[0]);
    expect(onSettleOpenChange).toHaveBeenLastCalledWith(true);
  });

  it('confirming SettleSheet punches via POST /orders/manual with paymentMethod set (single atomic call)', async () => {
    render(<SuperFlashScreen {...props()} />);
    fireEvent.click(screen.getByRole('button', { name: /Cold Coffee/ }));
    fireEvent.click(screen.getAllByRole('button', { name: /^pay$/i })[0]);
    fireEvent.click(screen.getByRole('button', { name: /^cash$/i }));
    fireEvent.click(screen.getByRole('button', { name: /pay & punch/i }));
    await waitFor(() => expect(axios.post).toHaveBeenCalledWith(
      '/restaurants/r1/orders/manual',
      expect.objectContaining({
        orderType: 'counter',
        isTakeaway: true,
        paymentMethod: 'cash',
        items: expect.arrayContaining([expect.objectContaining({ menuItemId: 'm1', quantity: 1 })]),
      }),
    ));
  });

  it('after a successful punch, calls onPunched and clears the cart', async () => {
    const onPunched = vi.fn();
    render(<SuperFlashScreen {...props({ onPunched })} />);
    fireEvent.click(screen.getByRole('button', { name: /Cold Coffee/ }));
    fireEvent.click(screen.getAllByRole('button', { name: /^pay$/i })[0]);
    fireEvent.click(screen.getByRole('button', { name: /^cash$/i }));
    fireEvent.click(screen.getByRole('button', { name: /pay & punch/i }));
    await waitFor(() => expect(onPunched).toHaveBeenCalled());
    expect(screen.getAllByText(/cart empty/i).length).toBeGreaterThan(0);
  });

  it('the Back button calls onBack — the only way off this screen', () => {
    const onBack = vi.fn();
    render(<SuperFlashScreen {...props({ onBack })} />);
    fireEvent.click(screen.getByRole('button', { name: /^back$/i }));
    expect(onBack).toHaveBeenCalled();
  });

  // Same "/pos" chrome-free entry point SpotMapPage's spot-grid home already
  // offers (fullScreenPos.test.jsx's "SpotMapPage fullscreen prop" block) —
  // Super Flash POS is a counter kiosk screen and earns the same escape hatch.
  describe('Full screen entry', () => {
    it('shows a "Full screen" button by default', () => {
      render(<SuperFlashScreen {...props()} />);
      expect(screen.getByRole('button', { name: /full screen/i })).toBeInTheDocument();
    });

    it('hides it when already mounted inside the chrome-free /pos shell (fullscreen prop true)', () => {
      render(<SuperFlashScreen {...props({ fullscreen: true })} />);
      expect(screen.queryByRole('button', { name: /full screen/i })).not.toBeInTheDocument();
    });

    // Full screen is a counter-kiosk concept — a phone is never the counter.
    // jsdom doesn't evaluate media queries, so `hidden md:flex` still renders
    // the button in the DOM; assert the responsive classes directly instead,
    // matching SpotMapPage.jsx's own identical Full-screen button (`hidden
    // md:flex`), which this one is meant to stay consistent with.
    it('is hidden below the md breakpoint (mobile is never a counter kiosk)', () => {
      render(<SuperFlashScreen {...props()} />);
      const btn = screen.getByRole('button', { name: /full screen/i });
      expect(btn.className).toMatch(/\bhidden\b/);
      expect(btn.className).toMatch(/\bmd:flex\b/);
    });
  });

  it('adding a preset charge increases the running total', () => {
    render(<SuperFlashScreen {...props({ presetCharges: [{ name: 'Packaging', type: 'fixed', value: 10 }] })} />);
    fireEvent.click(screen.getByRole('button', { name: /Cold Coffee/ })); // ₹120
    fireEvent.click(screen.getByRole('button', { name: /^add charge$/i }));
    fireEvent.click(screen.getByRole('button', { name: /packaging/i }));
    expect(screen.getAllByText('₹130').length).toBeGreaterThan(0);
  });

  it('does not offer an auto-applied preset in the panel — the server already adds it on every takeaway punch', () => {
    render(<SuperFlashScreen {...props({
      presetCharges: [
        { name: 'Packaging', type: 'fixed', value: 10 },
        { name: 'Service Fee', type: 'fixed', value: 25, autoApplyTo: 'takeaway' },
      ],
    })} />);
    fireEvent.click(screen.getByRole('button', { name: /Cold Coffee/ }));
    fireEvent.click(screen.getByRole('button', { name: /^add charge$/i }));
    expect(screen.getByRole('button', { name: /packaging/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /service fee/i })).not.toBeInTheDocument();
  });

  it('punches with charges included in the payload when one was added', async () => {
    render(<SuperFlashScreen {...props({ presetCharges: [{ name: 'Packaging', type: 'fixed', value: 10 }] })} />);
    fireEvent.click(screen.getByRole('button', { name: /Cold Coffee/ }));
    fireEvent.click(screen.getByRole('button', { name: /^add charge$/i }));
    fireEvent.click(screen.getByRole('button', { name: /packaging/i }));
    fireEvent.click(screen.getAllByRole('button', { name: /^pay$/i })[0]);
    fireEvent.click(screen.getByRole('button', { name: /^cash$/i }));
    fireEvent.click(screen.getByRole('button', { name: /pay & punch/i }));
    await waitFor(() => expect(axios.post).toHaveBeenCalledWith(
      '/restaurants/r1/orders/manual',
      expect.objectContaining({
        charges: expect.arrayContaining([expect.objectContaining({ name: 'Packaging', amount: 10 })]),
      }),
    ));
  });

  // Super Flash POS's own cart lines never had a way to set a per-item kitchen
  // note ("no onion", "extra spicy") — OrderScreen has had this since launch
  // (OrderScreen.jsx's "+ Note" inline-edit pattern), but it was never ported
  // here, even though the cart-line data model and the punch payload
  // (SuperFlashScreen.jsx's `instructions` forwarding) already support it.
  describe('per-item kitchen note', () => {
    it('shows a "+ Note" control on a cart line', () => {
      render(<SuperFlashScreen {...props()} />);
      fireEvent.click(screen.getByRole('button', { name: /Cold Coffee/ }));
      expect(screen.getAllByRole('button', { name: /\+ note/i }).length).toBeGreaterThan(0);
    });

    it('typing a note and blurring shows it on the line', () => {
      render(<SuperFlashScreen {...props()} />);
      fireEvent.click(screen.getByRole('button', { name: /Cold Coffee/ }));
      fireEvent.click(screen.getAllByRole('button', { name: /\+ note/i })[0]);
      const input = screen.getAllByPlaceholderText(/no onion/i)[0];
      fireEvent.change(input, { target: { value: 'less spicy' } });
      fireEvent.blur(input);
      expect(screen.getAllByText(/note: less spicy/i).length).toBeGreaterThan(0);
    });

    it('forwards the note as instructions on the punch payload', async () => {
      render(<SuperFlashScreen {...props()} />);
      fireEvent.click(screen.getByRole('button', { name: /Cold Coffee/ }));
      fireEvent.click(screen.getAllByRole('button', { name: /\+ note/i })[0]);
      const input = screen.getAllByPlaceholderText(/no onion/i)[0];
      fireEvent.change(input, { target: { value: 'less spicy' } });
      fireEvent.blur(input);
      fireEvent.click(screen.getAllByRole('button', { name: /^pay$/i })[0]);
      fireEvent.click(screen.getByRole('button', { name: /^cash$/i }));
      fireEvent.click(screen.getByRole('button', { name: /pay & punch/i }));
      await waitFor(() => expect(axios.post).toHaveBeenCalledWith(
        '/restaurants/r1/orders/manual',
        expect.objectContaining({
          items: expect.arrayContaining([expect.objectContaining({ instructions: 'less spicy' })]),
        }),
      ));
    });
  });

  // Critical #1 + #2 (final-review-findings.md): `punch` used to take one arg and
  // silently drop SettleSheet's manualDiscount/offerPayload (order punched at full
  // price while the customer paid less), and had no re-entry guard or error
  // handling (double-tap → double-charge; a failed POST showed nothing).
  describe('Critical #1 + #2 — discount/offer forwarding, re-entry guard, error handling', () => {
    const pastDate = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const futureDate = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    const flatOffer = [{
      _id: 'off1', label: 'Flat 30 off', type: 'fixed', value: 30,
      isActive: true, startAt: pastDate, endAt: futureDate,
    }];

    it('a manual discount picked inside SettleSheet reaches the punch payload as manualDiscount', async () => {
      render(<SuperFlashScreen {...props()} />);
      fireEvent.click(screen.getByRole('button', { name: /Cold Coffee/ }));
      fireEvent.click(screen.getAllByRole('button', { name: /^pay$/i })[0]);
      fireEvent.click(screen.getByRole('button', { name: /^discount$/i }));
      fireEvent.change(screen.getByLabelText(/custom discount value/i), { target: { value: '30' } });
      fireEvent.click(screen.getByRole('button', { name: /apply custom discount/i }));
      fireEvent.click(screen.getByRole('button', { name: /^cash$/i }));
      fireEvent.click(screen.getByRole('button', { name: /pay & punch/i }));
      await waitFor(() => expect(axios.post).toHaveBeenCalledWith(
        '/restaurants/r1/orders/manual',
        expect.objectContaining({
          manualDiscount: expect.objectContaining({ type: 'fixed', value: 30 }),
        }),
      ));
    });

    it('an offer picked inside SettleSheet reaches the punch payload as offerId', async () => {
      render(<SuperFlashScreen {...props({ offers: flatOffer })} />);
      fireEvent.click(screen.getByRole('button', { name: /Cold Coffee/ }));
      fireEvent.click(screen.getAllByRole('button', { name: /^pay$/i })[0]);
      fireEvent.click(screen.getByRole('button', { name: /flat 30 off offer/i }));
      fireEvent.click(screen.getByRole('button', { name: /^cash$/i }));
      fireEvent.click(screen.getByRole('button', { name: /pay & punch/i }));
      await waitFor(() => expect(axios.post).toHaveBeenCalledWith(
        '/restaurants/r1/orders/manual',
        expect.objectContaining({ offerId: 'off1' }),
      ));
      // Never both — offerId takes precedence, matching payAndPunch's contract.
      expect(axios.post).toHaveBeenCalledWith(
        '/restaurants/r1/orders/manual',
        expect.not.objectContaining({ manualDiscount: expect.anything() }),
      );
    });

    it('a double-tap on Pay & punch does not double-POST', async () => {
      render(<SuperFlashScreen {...props()} />);
      fireEvent.click(screen.getByRole('button', { name: /Cold Coffee/ }));
      fireEvent.click(screen.getAllByRole('button', { name: /^pay$/i })[0]);
      fireEvent.click(screen.getByRole('button', { name: /^cash$/i }));
      const punchBtn = screen.getByRole('button', { name: /pay & punch/i });
      // Two synchronous taps, back to back — before the in-flight POST's promise
      // has a chance to resolve. SettleSheet's own `settling` flag flips back to
      // false in the same tick (it does not await onConfirm), so without
      // SuperFlashScreen's own placingRef guard this fires twice.
      fireEvent.click(punchBtn);
      fireEvent.click(punchBtn);
      await waitFor(() => expect(axios.post).toHaveBeenCalledTimes(1));
    });

    it('a failed POST shows an alert and leaves the cart intact for retry', async () => {
      const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => {});
      axios.post.mockImplementationOnce(() => Promise.reject({ response: { data: { error: 'Card declined' } } }));
      render(<SuperFlashScreen {...props()} />);
      fireEvent.click(screen.getByRole('button', { name: /Cold Coffee/ }));
      fireEvent.click(screen.getAllByRole('button', { name: /^pay$/i })[0]);
      fireEvent.click(screen.getByRole('button', { name: /^cash$/i }));
      fireEvent.click(screen.getByRole('button', { name: /pay & punch/i }));
      await waitFor(() => expect(alertSpy).toHaveBeenCalledWith('Card declined'));
      // Cart survives the failure — not silently cleared, so the cashier can retry
      // without re-picking every item.
      expect(screen.getByText(/Cart · 1 items/)).toBeInTheDocument();
      alertSpy.mockRestore();
    });
  });

  // Important #3 (final-review-findings.md): the desktop cart sidebar rendered
  // name/qty/price only, no controls — a wrong pick could only be corrected by
  // abandoning the whole cart via Back. Mobile had no cart-line list at all.
  describe('Important #3 — per-line cart edit controls', () => {
    it('desktop sidebar: decrementing a line reduces its quantity, and removes it at zero', () => {
      render(<SuperFlashScreen {...props()} />);
      // Anchored (`^`) so the query doesn't also match the CartLineRow's own
      // "Decrease Cold Coffee"/"Remove Cold Coffee" buttons once the cart has
      // the item — those aria-labels contain "Cold Coffee" too.
      fireEvent.click(screen.getByRole('button', { name: /^Cold Coffee/ }));
      fireEvent.click(screen.getByRole('button', { name: /^Cold Coffee/ })); // qty 2
      expect(screen.getByText('Cold Coffee ×2')).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: /Decrease Cold Coffee/i }));
      expect(screen.getByText('Cold Coffee ×1')).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: /Decrease Cold Coffee/i }));
      expect(screen.queryByText(/Cold Coffee ×/)).not.toBeInTheDocument();
      expect(screen.getAllByText(/cart empty/i).length).toBeGreaterThan(0);
    });

    it('desktop sidebar: removing a line drops it regardless of quantity', () => {
      render(<SuperFlashScreen {...props()} />);
      fireEvent.click(screen.getByRole('button', { name: /^Cold Coffee/ }));
      fireEvent.click(screen.getByRole('button', { name: /^Cold Coffee/ })); // qty 2
      fireEvent.click(screen.getByRole('button', { name: /Remove Cold Coffee/i }));
      expect(screen.queryByText(/Cold Coffee ×/)).not.toBeInTheDocument();
      expect(screen.getAllByText(/cart empty/i).length).toBeGreaterThan(0);
    });

    it('a wrong pick can be corrected without abandoning the whole cart via Back', () => {
      render(<SuperFlashScreen {...props()} />);
      fireEvent.click(screen.getByRole('button', { name: /^Cold Coffee/ }));
      fireEvent.click(screen.getByRole('button', { name: /^Fries/ }));
      fireEvent.click(screen.getByRole('button', { name: /Remove Fries/i }));
      // Cold Coffee survives — only the mis-tapped line was removed.
      expect(screen.getByText('Cold Coffee ×1')).toBeInTheDocument();
      expect(screen.queryByText(/Fries ×/)).not.toBeInTheDocument();
    });

    it('mobile: tapping the cart summary reveals the same per-line controls', () => {
      render(<SuperFlashScreen {...props()} />);
      fireEvent.click(screen.getByRole('button', { name: /^Cold Coffee/ }));
      expect(screen.queryByRole('button', { name: /Decrease Cold Coffee/i })).toBeInTheDocument(); // desktop's is always mounted
      fireEvent.click(screen.getByRole('button', { name: /^view cart$/i }));
      // Now two "Decrease Cold Coffee" controls exist — desktop sidebar + the
      // newly-revealed mobile panel (both mounted at once in jsdom, per the
      // dual-render note at the top of this file).
      expect(screen.getAllByRole('button', { name: /Decrease Cold Coffee/i }).length).toBe(2);
      fireEvent.click(screen.getByRole('button', { name: /^close cart$/i }));
      expect(screen.getAllByRole('button', { name: /Decrease Cold Coffee/i }).length).toBe(1);
    });
  });

  // Super Flash's SettleSheet (mode="cart") never passed `ebillEnabled`, so
  // "Settle & e-bill" never rendered here — and `punch` forwarded only
  // paymentMethod/paymentSplits from SettleSheet's onConfirm body, dropping
  // sendEbill/print/customerName/customerPhone. "Settle" (no print) also still
  // printed, since `print: false` was never forwarded either.
  describe('Settle & e-bill (Item 3)', () => {
    const ebillRestaurant = {
      _id: 'r1',
      settings: { fastPos: { captureCustomer: true }, whatsapp: { ebillEnabled: true } },
    };

    it('shows "Settle & e-bill" only when restaurant.settings.whatsapp.ebillEnabled is true', () => {
      render(<SuperFlashScreen {...props({ restaurant: ebillRestaurant })} />);
      fireEvent.click(screen.getByRole('button', { name: /Cold Coffee/ }));
      fireEvent.click(screen.getAllByRole('button', { name: /^pay$/i })[0]);
      expect(screen.getByRole('button', { name: /settle and send e-bill/i })).toBeInTheDocument();
    });

    it('does not show "Settle & e-bill" when the setting is off (default props)', () => {
      render(<SuperFlashScreen {...props()} />);
      fireEvent.click(screen.getByRole('button', { name: /Cold Coffee/ }));
      fireEvent.click(screen.getAllByRole('button', { name: /^pay$/i })[0]);
      expect(screen.queryByRole('button', { name: /settle and send e-bill/i })).not.toBeInTheDocument();
    });

    it('confirming "Settle & e-bill" forwards sendEbill:true, print:false, and customerPhone to the punch payload', async () => {
      render(<SuperFlashScreen {...props({ restaurant: ebillRestaurant })} />);
      fireEvent.change(screen.getByPlaceholderText(/customer name/i), { target: { value: 'Asha' } });
      fireEvent.change(screen.getByPlaceholderText(/phone/i), { target: { value: '9876543210' } });
      fireEvent.click(screen.getByRole('button', { name: /Cold Coffee/ }));
      fireEvent.click(screen.getAllByRole('button', { name: /^pay$/i })[0]);
      fireEvent.click(screen.getByRole('button', { name: /settle and send e-bill/i }));
      await waitFor(() => expect(axios.post).toHaveBeenCalledWith(
        '/restaurants/r1/orders/manual',
        expect.objectContaining({
          sendEbill: true,
          print: false,
          customerName: 'Asha',
          customerPhone: '9876543210',
        }),
      ));
    });

    it('plain "Settle" (no print) forwards print:false without sendEbill', async () => {
      render(<SuperFlashScreen {...props({ restaurant: ebillRestaurant })} />);
      fireEvent.click(screen.getByRole('button', { name: /Cold Coffee/ }));
      fireEvent.click(screen.getAllByRole('button', { name: /^pay$/i })[0]);
      fireEvent.click(screen.getByRole('button', { name: /settle without printing/i }));
      await waitFor(() => expect(axios.post).toHaveBeenCalledWith(
        '/restaurants/r1/orders/manual',
        expect.objectContaining({ print: false }),
      ));
      const calls = axios.post.mock.calls;
      expect(calls[calls.length - 1][1]).not.toHaveProperty('sendEbill');
    });
  });
});
