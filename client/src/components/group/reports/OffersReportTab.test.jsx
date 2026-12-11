import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../../../api/group.js', () => ({
  getGroupOffersReport: vi.fn(),
  enterBranchApi: vi.fn(),
  groupReportExportUrl: vi.fn((report, { format = 'csv' } = {}) => `http://localhost:5000/api/v1/group/reports/export/${report}?format=${format}`),
}));

vi.mock('../../../store/authStore.js', () => ({
  useAuthStore: Object.assign(() => ({}), {
    getState: () => ({ user: { groupId: 'g1' }, enterBranchSession: vi.fn() }),
  }),
}));

import { getGroupOffersReport } from '../../../api/group.js';
import OffersReportTab from './OffersReportTab.jsx';

const payload = {
  range: { from: '2026-07-12', to: '2026-07-12' },
  combined: [
    { key: 'flat10', label: 'Flat 10% off', type: 'percent', redemptions: 12, discountGiven: 1200, revenueOnOffer: 12000 },
  ],
  branches: [
    {
      restaurantId: 'r1',
      name: 'Bandra',
      access: 'full',
      live: true,
      offers: [
        { key: 'flat10', label: 'Flat 10% off', type: 'percent', redemptions: 8, discountGiven: 800, revenueOnOffer: 8000 },
      ],
    },
  ],
};

describe('OffersReportTab', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getGroupOffersReport.mockResolvedValue(payload);
    vi.spyOn(window, 'open').mockImplementation(() => {});
  });

  it('renders combined offer row + a branch name', async () => {
    render(
      <MemoryRouter>
        <OffersReportTab range={{ from: '2026-07-12', to: '2026-07-12' }} />
      </MemoryRouter>
    );
    expect((await screen.findAllByText('Flat 10% off')).length).toBeGreaterThan(0);
    expect(screen.getAllByText('Bandra')[0]).toBeInTheDocument();
  });

  it('exports CSV via window.open with the offers export URL', async () => {
    render(
      <MemoryRouter>
        <OffersReportTab range={{ from: '2026-07-12', to: '2026-07-12' }} />
      </MemoryRouter>
    );
    await screen.findAllByText('Bandra');
    fireEvent.click(screen.getByRole('button', { name: /export csv/i }));
    expect(window.open).toHaveBeenCalledWith(
      expect.stringContaining('/group/reports/export/offers'),
      '_blank'
    );
    expect(window.open).toHaveBeenCalledWith(expect.stringContaining('format=csv'), '_blank');
  });
});
