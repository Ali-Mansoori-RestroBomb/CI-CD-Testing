// client/src/pages/owner/__tests__/ReportsPnlPage.test.jsx
import { render, screen, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../api/reports.js', () => ({
  fetchPnlReport: vi.fn(),
  downloadPnlReport: vi.fn(),
  listPnlAdjustments: vi.fn(() => Promise.resolve([])),
  createPnlAdjustment: vi.fn(), deletePnlAdjustment: vi.fn(),
}));
vi.mock('../../../store/authStore.js', () => ({ useAuthStore: (sel) => sel({ user: { restaurantId: 'r1', role: 'owner' } }) }));
vi.mock('../../../context/RestaurantContext.jsx', () => ({ useRestaurant: () => ({ settings: {} }) }));
import { fetchPnlReport } from '../../../api/reports.js';
import ReportsPnlPage from '../ReportsPnlPage.jsx';

const report = { current: { netSales: 1000, cogs: 300, grossProfit: 700, labour: 200, primeCost: 500, operating: 100, netProfit: 400, revenueByChannel: { dine_in: 1000, counter: 0, delivery: 0, aggregator: 0 }, ratios: { foodCostPct: 30, labourPct: 20, primeCostPct: 50, grossPct: 70, netPct: 40 }, recipeCogs: null }, previous: null, deltas: null };

describe('ReportsPnlPage', () => {
  beforeEach(() => { localStorage.clear(); fetchPnlReport.mockResolvedValue(report); });
  it('owner defaults to Simple view (shows "You kept")', async () => {
    render(<ReportsPnlPage />);
    await waitFor(() => expect(screen.getByText(/You kept/i)).toBeInTheDocument());
  });
});
