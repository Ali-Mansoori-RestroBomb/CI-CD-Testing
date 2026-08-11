import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../../../../api/group.js', () => ({
  getGroupPnl: vi.fn(),
  enterBranchApi: vi.fn(),
  groupReportExportUrl: vi.fn(() => '#'),
}));

import { getGroupPnl } from '../../../../api/group.js';
import PnlTab from '../PnlTab.jsx';

const RANGE = { from: '2026-08-01', to: '2026-08-30' };

const withTargets = {
  range: RANGE,
  combined: {
    revenue: 1100000, cogs: 330000, grossProfit: 770000, labour: 200000, operating: 100000,
    netProfit: 470000, netMarginPct: 42.7, grossMarginPct: 70, foodCostPct: 30,
    targets: {
      foodCostPct: { target: 28, actual: 30, met: false, direction: 'max', kind: 'ratio', coveredBranches: 2, totalBranches: 2 },
    },
  },
  branches: [
    { restaurantId: 'r1', name: 'Andheri', live: true, access: 'full', revenue: 800000, netProfit: 340000, netMarginPct: 42.5, foodCostPct: 27,
      targets: { foodCostPct: { target: 28, actual: 27, met: true, direction: 'max', kind: 'ratio', source: 'chain' } } },
    { restaurantId: 'r2', name: 'Bandra', live: true, access: 'full', revenue: 300000, netProfit: 130000, netMarginPct: 43.3, foodCostPct: 39,
      targets: { foodCostPct: { target: 28, actual: 39, met: false, direction: 'max', kind: 'ratio', source: 'branch' } } },
  ],
};

const renderTab = () => render(<MemoryRouter><PnlTab range={RANGE} /></MemoryRouter>);

beforeEach(() => vi.clearAllMocks());

describe('PnlTab target annotation', () => {
  it('states met and missed in words, not only in colour', async () => {
    getGroupPnl.mockResolvedValue(withTargets);
    renderTab();
    expect(await screen.findByText(/on target/i)).toBeInTheDocument();
    expect(screen.getAllByText(/over target|under target/i).length).toBeGreaterThan(0);
  });

  it('leads with the gap as a number, not only a percentage', async () => {
    getGroupPnl.mockResolvedValue(withTargets);
    renderTab();
    // Bandra ran 39% against a 28% target — 11 points over, and that number is
    // what the CFO acts on.
    expect(await screen.findByText(/11\.0 pts over target/i)).toBeInTheDocument();
  });

  it('marks a branch whose target was overridden', async () => {
    getGroupPnl.mockResolvedValue(withTargets);
    renderTab();
    expect(await screen.findByText(/branch target/i)).toBeInTheDocument();
  });

  it('says how many branches a partial chain target covers, and gives no verdict', async () => {
    getGroupPnl.mockResolvedValue({
      ...withTargets,
      combined: { ...withTargets.combined, targets: { revenue: { partial: true, coveredBranches: 1, totalBranches: 2, direction: 'min', kind: 'money' } } },
    });
    renderTab();
    expect(await screen.findByText(/1 of 2 branches/i)).toBeInTheDocument();
  });

  it('says the chain targets disagree rather than inventing an average', async () => {
    getGroupPnl.mockResolvedValue({
      ...withTargets,
      combined: { ...withTargets.combined, targets: { foodCostPct: { mixed: true, direction: 'max', kind: 'ratio' } } },
    });
    renderTab();
    expect(await screen.findByText(/differs by branch/i)).toBeInTheDocument();
  });

  it('renders unchanged when the payload carries no targets at all', async () => {
    const { targets, ...combined } = withTargets.combined;
    getGroupPnl.mockResolvedValue({
      ...withTargets, combined,
      branches: withTargets.branches.map(({ targets: _t, ...b }) => b),
    });
    renderTab();
    expect(await screen.findByText('Chain P&L')).toBeInTheDocument();
    expect(screen.queryByText(/on target/i)).toBeNull();
  });
});
