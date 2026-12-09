import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../../../api/group.js', () => ({
  getGroupGst: vi.fn(),
  enterBranchApi: vi.fn(),
  groupReportExportUrl: vi.fn((report, { format = 'csv' } = {}) => `http://localhost:5000/api/v1/group/reports/export/${report}?format=${format}`),
}));

vi.mock('../../../store/authStore.js', () => ({
  useAuthStore: Object.assign(() => ({}), {
    getState: () => ({ user: { groupId: 'g1' }, enterBranchSession: vi.fn() }),
  }),
}));

import { getGroupGst } from '../../../api/group.js';
import GstTab from './GstTab.jsx';

const payload = {
  range: { from: '2026-07-12', to: '2026-07-12' },
  combined: { taxable: 100000, cgst: 2500, sgst: 2500, totalTax: 5000, grandTotal: 105000 },
  branches: [
    {
      restaurantId: 'r1',
      name: 'Bandra',
      access: 'full',
      gstin: '27ABCDE1234F1Z5',
      live: true,
      taxable: 100000,
      cgst: 2500,
      sgst: 2500,
      totalTax: 5000,
      grandTotal: 105000,
    },
  ],
};

describe('GstTab', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getGroupGst.mockResolvedValue(payload);
    vi.spyOn(window, 'open').mockImplementation(() => {});
  });

  it('renders the branch GSTIN', async () => {
    render(
      <MemoryRouter>
        <GstTab range={{ from: '2026-07-12', to: '2026-07-12' }} />
      </MemoryRouter>
    );
    expect(await screen.findByText('27ABCDE1234F1Z5')).toBeInTheDocument();
  });
});
