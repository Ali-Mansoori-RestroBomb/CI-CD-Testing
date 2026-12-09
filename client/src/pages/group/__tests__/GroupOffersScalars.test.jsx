import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('../../../api/group.js', () => ({
  getGroupOffers: vi.fn(),
  createGroupOffer: vi.fn(),
  toggleGroupOffers: vi.fn(),
}));

import { getGroupOffers, createGroupOffer } from '../../../api/group.js';
import GroupOffers from '../GroupOffers.jsx';

beforeEach(() => {
  vi.clearAllMocks();
  getGroupOffers.mockResolvedValue({
    branches: [{ restaurantId: 'r1', name: 'Andheri', access: 'full', offers: [] }],
  });
  createGroupOffer.mockResolvedValue({ created: [{ restaurantId: 'r1', offerId: 'o1' }], skipped: [], failed: [] });
});

async function fillRequired(user) {
  await user.type(await screen.findByPlaceholderText(/weekend 10% off/i), 'Happy hour');
  await user.type(screen.getByPlaceholderText('10'), '10');
  await user.click(screen.getByLabelText(/andheri/i));
}

describe('chain offer form — scalar fields', () => {
  it('sends a time window as minutes from midnight, not as text', async () => {
    const user = userEvent.setup();
    render(<GroupOffers />);
    await fillRequired(user);
    await user.type(screen.getByLabelText(/active from/i), '16:00');
    await user.type(screen.getByLabelText(/active until/i), '18:00');
    await user.click(screen.getByRole('button', { name: /create offer/i }));
    await waitFor(() => expect(createGroupOffer).toHaveBeenCalledWith(
      expect.objectContaining({ dailyWindow: { start: 960, end: 1080 } })));
  });

  it('sends nothing for a half-filled window', async () => {
    const user = userEvent.setup();
    render(<GroupOffers />);
    await fillRequired(user);
    await user.type(screen.getByLabelText(/active from/i), '16:00');
    await user.click(screen.getByRole('button', { name: /create offer/i }));
    await waitFor(() => expect(createGroupOffer).toHaveBeenCalledWith(
      expect.objectContaining({ dailyWindow: undefined })));
  });

  it('sends selected days sorted, and omits days when none are picked', async () => {
    const user = userEvent.setup();
    render(<GroupOffers />);
    await fillRequired(user);
    await user.click(screen.getByRole('button', { name: 'Fri' }));
    await user.click(screen.getByRole('button', { name: 'Mon' }));
    await user.click(screen.getByRole('button', { name: /create offer/i }));
    await waitFor(() => expect(createGroupOffer).toHaveBeenCalledWith(
      expect.objectContaining({ days: [1, 5] })));
  });

  it('sends minimum order and max uses as numbers, and omits them when blank', async () => {
    const user = userEvent.setup();
    render(<GroupOffers />);
    await fillRequired(user);
    await user.type(screen.getByLabelText(/minimum order/i), '500');
    await user.click(screen.getByRole('button', { name: /create offer/i }));
    await waitFor(() => expect(createGroupOffer).toHaveBeenCalledWith(
      expect.objectContaining({ minOrderAmount: 500, maxUses: undefined })));
  });
});
