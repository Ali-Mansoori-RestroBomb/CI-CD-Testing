import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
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
    const met = await screen.findByText(/on target/i);
    const missed = screen.getAllByText(/over target|under target/i);
    expect(missed.length).toBeGreaterThan(0);
    // The label alone isn't the guard: the spec requires state carried by an
    // icon AND a label, never colour alone. Without the icon assertion this
    // test would still pass with TargetMetIcon deleted from the verdict.
    expect(met.querySelector('svg')).toBeTruthy();
    expect(missed[0].querySelector('svg')).toBeTruthy();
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
    // Bandra's target has source: 'branch' (an override); Andheri's has
    // source: 'chain' (the default). Matching "branch target" ANYWHERE in the
    // DOM would pass even if it were misattributed to Andheri, so scope each
    // assertion to that branch's own Detail-table row. Both names also appear
    // in the "By branch" bars above the table, so pick the match that sits in
    // a <tr> rather than assuming there's only one.
    const rowFor = async (name) => {
      const matches = await screen.findAllByText(name);
      const row = matches.map((el) => el.closest('tr')).find(Boolean);
      if (!row) throw new Error(`No Detail table row found for "${name}"`);
      return row;
    };
    const andheriRow = await rowFor('Andheri');
    const bandraRow = await rowFor('Bandra');
    expect(within(bandraRow).getByText(/branch target/i)).toBeInTheDocument();
    expect(within(andheriRow).queryByText(/branch target/i)).toBeNull();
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
