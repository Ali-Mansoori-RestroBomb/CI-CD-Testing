// client/src/components/owner/pnl/__tests__/PnlManualAdjustments.test.jsx
import { render, screen, waitFor } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
vi.mock('../../../../api/reports.js', () => ({
  listPnlAdjustments: vi.fn(() => Promise.resolve([{ _id: 'a1', label: 'Depreciation', amount: 15000, pnlGroup: 'operating', occurredAt: '2026-04-15' }])),
  createPnlAdjustment: vi.fn(() => Promise.resolve({})),
  deletePnlAdjustment: vi.fn(() => Promise.resolve()),
}));
import PnlManualAdjustments from '../PnlManualAdjustments.jsx';

describe('PnlManualAdjustments', () => {
  it('lists existing adjustments', async () => {
    render(<PnlManualAdjustments restaurantId="r1" from="2026-04-01" to="2026-04-30" onChange={() => {}} />);
    await waitFor(() => expect(screen.getByText('Depreciation')).toBeInTheDocument());
  });
});
