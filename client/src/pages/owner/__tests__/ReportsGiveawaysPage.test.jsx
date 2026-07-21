import { render, screen, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../api/reports.js', () => ({ fetchGiveawayReport: vi.fn() }));
vi.mock('../../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ user: { restaurantId: 'r1', role: 'owner' } }),
}));

import { fetchGiveawayReport } from '../../../api/reports.js';
import ReportsGiveawaysPage from '../ReportsGiveawaysPage.jsx';

const sample = {
  total: { count: 3, cost: 70, menu: 170 },
  byDish: [{ name: 'Samosa', qty: 3, menu: 140 }, { name: 'Tea', qty: 1, menu: 30 }],
  byStaff: [{ staffId: 's1', staffName: 'Ramesh', count: 2, cost: 60, menu: 140 }],
  byReason: [{ reason: 'staff_meal', count: 2, cost: 60, menu: 140 }],
  range: { from: '2026-07-01', to: '2026-07-21', label: 'Jul 2026' },
};

beforeEach(() => { vi.clearAllMocks(); fetchGiveawayReport.mockResolvedValue(sample); });

describe('ReportsGiveawaysPage', () => {
  it('renders the by-dish, by-staff and by-reason breakdowns', async () => {
    render(<ReportsGiveawaysPage />);
    await waitFor(() => expect(screen.getByText(/Samosa/)).toBeInTheDocument());
    expect(screen.getByText(/Ramesh/)).toBeInTheDocument();
    expect(screen.getByText(/staff meal/i)).toBeInTheDocument();
    expect(screen.getAllByText(/₹170/).length).toBeGreaterThanOrEqual(1);
  });

  it('shows an empty state when nothing was given away', async () => {
    fetchGiveawayReport.mockResolvedValue({ total: { count: 0, cost: 0, menu: 0 }, byDish: [], byStaff: [], byReason: [], range: { from: '2026-07-01', to: '2026-07-21', label: 'Jul 2026' } });
    render(<ReportsGiveawaysPage />);
    await waitFor(() => expect(screen.getByText(/nothing given away/i)).toBeInTheDocument());
  });
});
