import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('../../../api/group.js', () => ({
  getGroupOffers: vi.fn(),
  createGroupOffer: vi.fn(),
  toggleGroupOffers: vi.fn(),
}));

import { getGroupOffers } from '../../../api/group.js';
import GroupOffers from '../GroupOffers.jsx';

const withOffers = (offers) => ({
  branches: [{ restaurantId: 'r1', name: 'Andheri', access: 'full', offers }],
});

beforeEach(() => vi.clearAllMocks());

describe('chain offer summaries', () => {
  it('describes a combo by its dish count and price, never as undefined', async () => {
    getGroupOffers.mockResolvedValue(withOffers([{
      id: 'o1', label: 'Chai + Puff', type: 'combo', isActive: true,
      comboItems: [{ itemId: 'a', qty: 1 }, { itemId: 'b', qty: 1 }], comboPrice: 60,
      startAt: '2026-08-12', endAt: '2026-08-19',
    }]));
    render(<GroupOffers />);
    expect(await screen.findByText(/2 dishes · ₹60/i)).toBeInTheDocument();
    expect(screen.queryByText(/undefined/i)).toBeNull();
  });

  it('describes a happy-hour price change by its dish count', async () => {
    getGroupOffers.mockResolvedValue(withOffers([{
      id: 'o2', label: 'Happy hour', type: 'price_override', isActive: true,
      priceOverrides: [{ itemId: 'a', newPrice: 25 }],
      startAt: '2026-08-12', endAt: '2026-08-19',
    }]));
    render(<GroupOffers />);
    expect(await screen.findByText(/new price on 1 dish/i)).toBeInTheDocument();
    expect(screen.queryByText(/undefined/i)).toBeNull();
  });

  it('shows the daily window when an offer has one', async () => {
    getGroupOffers.mockResolvedValue(withOffers([{
      id: 'o3', label: 'Evening 10%', type: 'percentage', value: 10, isActive: true,
      dailyWindow: { start: 960, end: 1080 },
      startAt: '2026-08-12', endAt: '2026-08-19',
    }]));
    render(<GroupOffers />);
    expect(await screen.findByText(/16:00–18:00/)).toBeInTheDocument();
  });

  it('still describes a plain percentage offer the old way', async () => {
    getGroupOffers.mockResolvedValue(withOffers([{
      id: 'o4', label: 'Flat 10', type: 'percentage', value: 10, isActive: true,
      startAt: '2026-08-12', endAt: '2026-08-19',
    }]));
    render(<GroupOffers />);
    expect(await screen.findByText(/Percentage · 10%/)).toBeInTheDocument();
  });
});
