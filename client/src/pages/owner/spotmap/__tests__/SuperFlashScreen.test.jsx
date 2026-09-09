import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../../api/axiosInstance.js', () => ({
  default: { post: vi.fn(() => Promise.resolve({ data: { order: { _id: 'o1' } } })) },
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
});
