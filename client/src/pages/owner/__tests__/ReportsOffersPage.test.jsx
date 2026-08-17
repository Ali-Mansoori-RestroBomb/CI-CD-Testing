import { render, screen, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../api/reports.js', () => ({ fetchOfferReport: vi.fn() }));
vi.mock('../../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ user: { restaurantId: 'r1', role: 'owner' } }),
}));

import { fetchOfferReport } from '../../../api/reports.js';
import ReportsOffersPage from '../ReportsOffersPage.jsx';

const sample = {
  rows: [
    { key: 'offer:a', kind: 'offer', offerId: 'a', label: 'Combo50', code: 'C50', redemptions: 12, discountGiven: 600, revenue: 4320, returnPerRupee: 7.2 },
    { key: 'offer:b', kind: 'offer', offerId: 'b', label: 'Happy10', code: null, redemptions: 4, discountGiven: 120, revenue: 1800, returnPerRupee: 15 },
    { key: 'manual:Owner comp', kind: 'manual', offerId: null, label: 'Owner comp', code: null, redemptions: 6, discountGiven: 540, revenue: 3000, returnPerRupee: 5.6 },
    { key: 'combo:c', kind: 'combo', offerId: 'c', label: 'Combo: Chai+Samosa', code: null, redemptions: 3, discountGiven: 90, revenue: 800, returnPerRupee: 8.9 },
  ],
  totals: { redemptions: 25, discountGiven: 1350, revenue: 9920 },
  unused: [{ offerId: 'z', label: 'NeverUsed', code: null }],
  range: { from: '2026-07-01', to: '2026-07-21', label: 'Jul 2026' },
};

beforeEach(() => { vi.clearAllMocks(); fetchOfferReport.mockResolvedValue(sample); });

describe('ReportsOffersPage', () => {
  it('renders per-offer rows, return-per-rupee, and the unused list', async () => {
    render(<ReportsOffersPage />);
    await waitFor(() => expect(screen.getByText(/Combo50/)).toBeInTheDocument());
    expect(screen.getByText(/Happy10/)).toBeInTheDocument();
    expect(screen.getByText(/7\.2/)).toBeInTheDocument();
    expect(screen.getByText(/NeverUsed/)).toBeInTheDocument();
  });

  it('shows manual discounts and combos alongside engine offers, each tagged', async () => {
    render(<ReportsOffersPage />);
    await waitFor(() => expect(screen.getByText(/Owner comp/)).toBeInTheDocument());
    expect(screen.getByText(/Combo: Chai\+Samosa/)).toBeInTheDocument();
    expect(screen.getAllByText('Offer').length).toBe(2);
    expect(screen.getByText('Manual')).toBeInTheDocument();
    expect(screen.getByText('Combo')).toBeInTheDocument();
    // the header now speaks of discounts, not just offers
    expect(screen.getByText(/Discounts given/)).toBeInTheDocument();
  });

  it('explains that revenue is shared when a bill used more than one discount', async () => {
    render(<ReportsOffersPage />);
    await waitFor(() => expect(screen.getByText(/never double-count/i)).toBeInTheDocument());
  });

  it('shows an empty state when nothing was discounted', async () => {
    fetchOfferReport.mockResolvedValue({ rows: [], totals: { redemptions: 0, discountGiven: 0, revenue: 0 }, unused: [], range: { from: '2026-07-01', to: '2026-07-21', label: 'Jul 2026' } });
    render(<ReportsOffersPage />);
    await waitFor(() => expect(screen.getByText(/no discounts given/i)).toBeInTheDocument());
  });
});
