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
  lines: [
    { orderId: 'o1', at: '2026-07-10T06:00:00.000Z', staffName: 'Ramesh', reason: 'staff_meal', cost: 40, menu: 90, items: [{ name: 'Samosa', qty: 1, menu: 90 }] },
    { orderId: 'o2', at: '2026-07-11T06:00:00.000Z', staffName: 'Ramesh', reason: 'staff_meal', cost: 20, menu: 50, items: [{ name: 'Samosa', qty: 2, menu: 50 }] },
    { orderId: 'o3', at: '2026-07-12T06:00:00.000Z', staffName: 'Sita', reason: 'complimentary', cost: 10, menu: 30, items: [{ name: 'Tea', qty: 1, menu: 30 }] },
  ],
  range: { from: '2026-07-01', to: '2026-07-21', label: 'Jul 2026' },
};

beforeEach(() => { vi.clearAllMocks(); fetchGiveawayReport.mockResolvedValue(sample); });

describe('ReportsGiveawaysPage', () => {
  it('renders one ledger row per give-away ticket with its staff, reason and dishes', async () => {
    render(<ReportsGiveawaysPage />);
    await waitFor(() => expect(screen.getAllByText(/Samosa/).length).toBeGreaterThan(0));

    // staff + reason travel together on the ticket header — the point of the merge
    expect(screen.getAllByText(/Ramesh · Staff meal/).length).toBe(2);
    expect(screen.getByText(/Sita · Complimentary/)).toBeInTheDocument();
    expect(screen.getByText(/Tea/)).toBeInTheDocument();
    expect(screen.getAllByText(/₹170/).length).toBeGreaterThanOrEqual(1);

    // the three separate breakdown panels are gone
    expect(screen.queryByText(/^By dish$/)).toBeNull();
    expect(screen.queryByText(/^By staff$/)).toBeNull();
    expect(screen.queryByText(/^By reason$/)).toBeNull();
  });

  it('shows an empty state when nothing was given away', async () => {
    fetchGiveawayReport.mockResolvedValue({ total: { count: 0, cost: 0, menu: 0 }, byDish: [], byStaff: [], byReason: [], lines: [], range: { from: '2026-07-01', to: '2026-07-21', label: 'Jul 2026' } });
    render(<ReportsGiveawaysPage />);
    await waitFor(() => expect(screen.getByText(/nothing given away/i)).toBeInTheDocument());
  });
});
