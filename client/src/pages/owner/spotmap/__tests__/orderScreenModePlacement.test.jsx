import { render, screen } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../../../../api/axiosInstance.js', () => ({
  default: { get: vi.fn(() => Promise.resolve({ data: [] })), post: vi.fn(() => Promise.resolve({ data: {} })) },
}));
vi.mock('../../../../api/upsell.js', () => ({ getUpsellPairings: vi.fn(() => Promise.resolve([])), trackUpsell: vi.fn() }));
vi.mock('../../../../context/RestaurantContext.jsx', () => ({ useRefetchRestaurant: () => vi.fn() }));

import OrderScreen from '../OrderScreen.jsx';

const MENU = [{ _id: 'm1', name: 'Pav Bhaji', category: 'Mains', price: 120 }];

const props = {
  restaurantId: 'r1',
  target: { tableId: 't1', label: 'Spot 1' },
  menu: MENU,
  favorites: [],
  offers: [],
  fastOrderMode: 'both',
  restaurant: { _id: 'r1', settings: { fastPos: { captureCustomer: false } }, flags: {} },
  onBack: () => {},
  onPunched: () => {},
};

function setViewport(narrow) {
  const listeners = new Set();
  window.matchMedia = vi.fn(() => ({
    matches: narrow,
    addEventListener: (_, fn) => listeners.add(fn),
    removeEventListener: (_, fn) => listeners.delete(fn),
  }));
}

beforeEach(() => vi.clearAllMocks());
afterEach(() => { delete window.matchMedia; });

describe('order mode placement', () => {
  it('renders the toggle exactly ONCE on a phone', async () => {
    // Two copies hidden with md:hidden / hidden md:flex would both sit in the
    // DOM — two live buttons for one control, and every query for it ambiguous.
    setViewport(true);
    render(<OrderScreen {...props} />);
    expect(await screen.findAllByRole('button', { name: /^takeaway$/i })).toHaveLength(1);
  });

  it('puts it ABOVE the item grid on a phone, not in the cart', async () => {
    // The whole point: the mode filters the menu by service type and sets the
    // price of every line, so it must be reachable before anything is punched.
    // In the cart sheet it could not be — that sheet will not open on an empty
    // cart.
    setViewport(true);
    const { container } = render(<OrderScreen {...props} />);
    const takeaway = await screen.findByRole('button', { name: /^takeaway$/i });
    const grid = container.querySelector('[data-testid="category-rail"]')
      || screen.getByText('Pav Bhaji');
    // DOCUMENT_POSITION_FOLLOWING === the grid comes after the toggle.
    expect(takeaway.compareDocumentPosition(grid) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('renders it exactly once on a wide screen too', async () => {
    setViewport(false);
    render(<OrderScreen {...props} />);
    expect(await screen.findAllByRole('button', { name: /^takeaway$/i })).toHaveLength(1);
  });

  it('shows no toggle at all when the store is dine-in only with no delivery', async () => {
    // K-Town, Benne Podi before today, Bestie Toastie, Radhe Desserts, Affocarto.
    setViewport(true);
    render(<OrderScreen {...props} fastOrderMode="dine_in" />);
    // Anchor on the search box: it is always present, unlike the toggle itself.
    await screen.findByPlaceholderText(/search items/i);
    expect(screen.queryByRole('button', { name: /^takeaway$/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /^dine-in$/i })).toBeNull();
  });
});
