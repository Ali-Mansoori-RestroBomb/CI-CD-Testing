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
    { offerId: 'a', label: 'Combo50', code: 'C50', redemptions: 12, discountGiven: 600, revenue: 4320, returnPerRupee: 7.2 },
    { offerId: 'b', label: 'Happy10', code: null, redemptions: 4, discountGiven: 120, revenue: 1800, returnPerRupee: 15 },
  ],
  totals: { redemptions: 16, discountGiven: 720, revenue: 6120 },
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

  it('shows an empty state when no offers were used', async () => {
    fetchOfferReport.mockResolvedValue({ rows: [], totals: { redemptions: 0, discountGiven: 0, revenue: 0 }, unused: [], range: { from: '2026-07-01', to: '2026-07-21', label: 'Jul 2026' } });
    render(<ReportsOffersPage />);
    await waitFor(() => expect(screen.getByText(/no offers used/i)).toBeInTheDocument());
  });
});
