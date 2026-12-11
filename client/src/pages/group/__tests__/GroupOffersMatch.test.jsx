import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('../../../api/group.js', () => ({
  getGroupOffers: vi.fn(),
  createGroupOffer: vi.fn(),
  toggleGroupOffers: vi.fn(),
  getGroupOfferItems: vi.fn(),
  previewGroupOfferMatch: vi.fn(),
}));

import { getGroupOffers, getGroupOfferItems, previewGroupOfferMatch } from '../../../api/group.js';
import GroupOffers from '../GroupOffers.jsx';

beforeEach(() => {
  vi.clearAllMocks();
  getGroupOffers.mockResolvedValue({
    branches: [
      { restaurantId: 'r1', name: 'Andheri', access: 'full', offers: [] },
      { restaurantId: 'r2', name: 'Bandra', access: 'full', offers: [] },
    ],
  });
  getGroupOfferItems.mockResolvedValue({
    restaurantId: 'r1',
    items: [{ id: 'a1', name: 'Masala Chai', price: 40, category: 'B' }],
  });
});

async function pickCombo(user) {
  render(<GroupOffers />);
  await user.selectOptions(await screen.findByLabelText(/^type$/i), 'combo');
  await screen.findByText('Masala Chai');
  await user.click(screen.getByLabelText(/add masala chai/i));
  await user.click(screen.getByLabelText(/andheri/i));
  await user.click(screen.getByLabelText(/bandra/i));
}

describe('chain offer match panel', () => {
  it('says which branches matched and which are short', async () => {
    previewGroupOfferMatch.mockResolvedValue({ branches: [
      { restaurantId: 'r1', name: 'Andheri', matched: [{ name: 'Masala Chai', price: 40 }], missing: [], ambiguous: [], itemsSubtotal: 40 },
      { restaurantId: 'r2', name: 'Bandra', matched: [], missing: ['Masala Chai'], ambiguous: [], itemsSubtotal: 0 },
    ] });
    const user = userEvent.setup();
    await pickCombo(user);
    expect(await screen.findByText(/1 of 1 dishes/i)).toBeInTheDocument();
    expect(await screen.findByText(/missing “Masala Chai”/i)).toBeInTheDocument();
  });

  it('warns when a combo price is not below a branch own item total', async () => {
    // createOfferForRestaurant refuses comboPrice >= that branch's price sum,
    // and branch prices differ — so this must be visible before publishing.
    previewGroupOfferMatch.mockResolvedValue({ branches: [
      { restaurantId: 'r1', name: 'Andheri', matched: [{ name: 'Masala Chai', price: 40 }], missing: [], ambiguous: [], itemsSubtotal: 40 },
    ] });
    const user = userEvent.setup();
    await pickCombo(user);
    await user.type(await screen.findByLabelText(/combo price/i), '50');
    expect(await screen.findByText(/must be under ₹40/i)).toBeInTheDocument();
  });

  it('flags a duplicate dish name as ambiguous rather than silently picking one', async () => {
    previewGroupOfferMatch.mockResolvedValue({ branches: [
      { restaurantId: 'r1', name: 'Andheri', matched: [], missing: [], ambiguous: ['Masala Chai'], itemsSubtotal: 0 },
    ] });
    const user = userEvent.setup();
    await pickCombo(user);
    expect(await screen.findByText(/two dishes named/i)).toBeInTheDocument();
  });

  it('asks for no preview when no dishes are picked', async () => {
    const user = userEvent.setup();
    render(<GroupOffers />);
    await user.click(await screen.findByLabelText(/andheri/i));
    expect(previewGroupOfferMatch).not.toHaveBeenCalled();
  });
});
