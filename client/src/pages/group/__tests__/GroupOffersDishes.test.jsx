import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('../../../api/group.js', () => ({
  getGroupOffers: vi.fn(),
  createGroupOffer: vi.fn(),
  toggleGroupOffers: vi.fn(),
  getGroupOfferItems: vi.fn(),
  previewGroupOfferMatch: vi.fn(),
}));

import { getGroupOffers, createGroupOffer, getGroupOfferItems, previewGroupOfferMatch } from '../../../api/group.js';
import GroupOffers from '../GroupOffers.jsx';

const ITEMS = [
  { id: 'a1', name: 'Masala Chai', price: 40, category: 'Beverages' },
  { id: 'a2', name: 'Veg Puff', price: 30, category: 'Snacks' },
];

beforeEach(() => {
  vi.clearAllMocks();
  getGroupOffers.mockResolvedValue({
    branches: [
      { restaurantId: 'r1', name: 'Andheri', access: 'full', offers: [] },
      { restaurantId: 'r2', name: 'Bandra', access: 'full', offers: [] },
    ],
  });
  getGroupOfferItems.mockResolvedValue({ restaurantId: 'r1', items: ITEMS });
  previewGroupOfferMatch.mockResolvedValue({ branches: [] });
  createGroupOffer.mockResolvedValue({ created: [], skipped: [], failed: [] });
});

describe('chain offer form — dishes', () => {
  it('offers all four types, not just percentage and fixed', async () => {
    render(<GroupOffers />);
    const select = await screen.findByLabelText(/^type$/i);
    const values = Array.from(select.querySelectorAll('option')).map((o) => o.value);
    expect(values).toEqual(expect.arrayContaining(['percentage', 'fixed', 'combo', 'price_override']));
  });

  it('does not ask for dishes for a plain percentage offer', async () => {
    render(<GroupOffers />);
    await screen.findByLabelText(/^type$/i);
    expect(screen.queryByLabelText(/pick dishes from/i)).toBeNull();
  });

  it('loads the source branch menu once a dish-based type is chosen', async () => {
    const user = userEvent.setup();
    render(<GroupOffers />);
    await user.selectOptions(await screen.findByLabelText(/^type$/i), 'combo');
    await waitFor(() => expect(getGroupOfferItems).toHaveBeenCalled());
    expect(await screen.findByText('Masala Chai')).toBeInTheDocument();
  });

  it('sends dish NAMES, never ids', async () => {
    const user = userEvent.setup();
    render(<GroupOffers />);
    await user.selectOptions(await screen.findByLabelText(/^type$/i), 'combo');
    await screen.findByText('Masala Chai');
    await user.click(screen.getByLabelText(/add masala chai/i));
    await user.click(screen.getByLabelText(/add veg puff/i));
    await user.type(await screen.findByLabelText(/combo price/i), '60');
    await user.type(screen.getByPlaceholderText(/weekend 10% off/i), 'Chai + Puff');
    await user.click(screen.getByLabelText(/andheri/i));
    await user.click(screen.getByRole('button', { name: /create offer/i }));

    await waitFor(() => expect(createGroupOffer).toHaveBeenCalled());
    const sent = createGroupOffer.mock.calls[0][0];
    expect(sent.comboItems).toEqual([
      { name: 'Masala Chai', qty: 1 },
      { name: 'Veg Puff', qty: 1 },
    ]);
    expect(sent.comboPrice).toBe(60);
    // The whole point: an id is meaningless outside its own branch.
    expect(JSON.stringify(sent)).not.toContain('a1');
  });

  it('sends item names for an item-scoped percentage offer', async () => {
    const user = userEvent.setup();
    render(<GroupOffers />);
    await user.click(await screen.findByLabelText(/limit to certain dishes/i));
    await screen.findByText('Masala Chai');
    await user.click(screen.getByLabelText(/add masala chai/i));
    await user.type(screen.getByPlaceholderText(/weekend 10% off/i), 'Chai 10%');
    await user.type(screen.getByPlaceholderText('10'), '10');
    await user.click(screen.getByLabelText(/andheri/i));
    await user.click(screen.getByRole('button', { name: /create offer/i }));
    await waitFor(() => expect(createGroupOffer).toHaveBeenCalledWith(
      expect.objectContaining({ itemNames: ['Masala Chai'] })));
  });
});
