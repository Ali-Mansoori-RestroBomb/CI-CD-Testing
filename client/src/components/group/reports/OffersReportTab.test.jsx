import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('../../../api/group.js', () => ({
  getGroupOffersReport: vi.fn(),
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
  });

  it('renders combined offer row + a branch name', async () => {
    render(<OffersReportTab range={{ from: '2026-07-12', to: '2026-07-12' }} />);
    expect((await screen.findAllByText('Flat 10% off')).length).toBeGreaterThan(0);
    expect(screen.getByText('Bandra')).toBeInTheDocument();
  });
});
