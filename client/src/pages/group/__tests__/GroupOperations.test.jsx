import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('../../../api/group.js', () => ({
  listGroupTasks: vi.fn(),
  createGroupTask: vi.fn(),
  getGroupCompliance: vi.fn(),
  getGroupMe: vi.fn(),
}));

import { listGroupTasks, getGroupCompliance, getGroupMe } from '../../../api/group.js';
import GroupOperations from '../GroupOperations.jsx';

// Four branches, four tasks, two healthy branches, one failure — deliberately
// not all the same number, so a count assertion cannot pass by coincidence.
const payload = {
  date: '2026-08-16',
  totalTasks: 4,
  branches: [
    { restaurantId: 'a', name: 'Bhayandar', error: null, notEnabled: false, tasks: [
      { _id: '1', title: 'Fryer', status: 'submitted' },
      { _id: '2', title: 'Signage', status: 'open' },
      { _id: '3', title: 'Fridge', status: 'accepted' },
    ] },
    { restaurantId: 'b', name: 'Mira Road', error: 'connection reset', notEnabled: false, tasks: [] },
    { restaurantId: 'c', name: 'Kandivali', error: null, notEnabled: true, tasks: [] },
    { restaurantId: 'd', name: 'Borivali', error: null, notEnabled: false, tasks: [
      { _id: '4', title: 'Deep clean', status: 'flagged' },
    ] },
  ],
};

const totals = (rate, owed, done, neverFired = 0) => ({
  owed, done, rate, neverFired, autoDone: 0,
  onTime: 0, onTimeOf: 0, flagged: 0, resubmissions: 0,
  bySource: { checklist: owed, task: 0 },
});

const compliancePayload = {
  from: '2026-07-20', to: '2026-08-18',
  chainRate: 70,
  scoredCount: 2,
  branches: [
    { restaurantId: 'd', name: 'Borivali', error: null, notEnabled: false, totals: totals(50, 8, 4),
      report: { from: '2026-07-20', to: '2026-08-18', totals: totals(50, 8, 4), people: [], unclaimed: [], tasks: [], trend: [], photos: [] } },
    { restaurantId: 'a', name: 'Bhayandar', error: null, notEnabled: false, totals: totals(90, 20, 18, 3),
      report: { from: '2026-07-20', to: '2026-08-18', totals: totals(90, 20, 18, 3), people: [], unclaimed: [], tasks: [], trend: [], photos: [] } },
    { restaurantId: 'b', name: 'Mira Road', error: 'connection reset', notEnabled: false, totals: null, report: null },
    { restaurantId: 'c', name: 'Kandivali', error: null, notEnabled: true, totals: null, report: null },
  ],
};

beforeEach(() => {
  vi.clearAllMocks();
  listGroupTasks.mockResolvedValue(payload);
  getGroupCompliance.mockResolvedValue(compliancePayload);
  getGroupMe.mockResolvedValue({ branches: payload.branches.map((b) => ({ restaurantId: b.restaurantId, name: b.name })) });
});

describe('GroupOperations', () => {
  it('lists every branch, including the one that failed and the one not using ops', async () => {
    render(<GroupOperations />);
    expect(await screen.findByText('Bhayandar')).toBeInTheDocument();
    expect(screen.getByText('Mira Road')).toBeInTheDocument();
    expect(screen.getByText('Kandivali')).toBeInTheDocument();
    expect(screen.getByText('Borivali')).toBeInTheDocument();
  });

  it('says a branch could not be read, rather than showing it as having no work', async () => {
    // A failed branch rendered as an empty one looks compliant, which is the
    // worst possible failure for a screen whose job is spotting the outlet
    // that is not keeping up.
    render(<GroupOperations />);
    expect(await screen.findByText(/could not be read/i)).toBeInTheDocument();
  });

  it('says a branch is not using Operations, rather than showing it as behind', async () => {
    render(<GroupOperations />);
    expect(await screen.findByText(/not using operations/i)).toBeInTheDocument();
  });

  it('shows a healthy branch its task titles', async () => {
    render(<GroupOperations />);
    expect(await screen.findByText('Fryer')).toBeInTheDocument();
    expect(screen.getByText('Deep clean')).toBeInTheDocument();
  });

  it('surfaces a whole-page failure instead of rendering an empty chain', async () => {
    listGroupTasks.mockRejectedValue({ response: { data: { error: 'Group not found' } } });
    render(<GroupOperations />);
    expect(await screen.findByText(/group not found/i)).toBeInTheDocument();
  });
});

describe('GroupOperations — Compliance', () => {
  const openCompliance = async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    await userEvent.click(screen.getByRole('button', { name: /compliance/i }));
  };

  it('loads compliance only when the tab is opened', async () => {
    render(<GroupOperations />);
    await screen.findByText('Bhayandar');
    expect(getGroupCompliance).not.toHaveBeenCalled();
    await openCompliance();
    expect(getGroupCompliance).toHaveBeenCalled();
  });

  it('ranks branches worst first, with the count each rate is over', async () => {
    render(<GroupOperations />);
    await openCompliance();
    const rows = await screen.findAllByTestId('branch-rate');
    // Borivali 50% before Bhayandar 90% — the screen is opened to find the
    // problem, not to admire the branches that are fine.
    expect(rows[0]).toHaveTextContent('Borivali');
    expect(rows[0]).toHaveTextContent('50%');
    expect(rows[0]).toHaveTextContent('4 of 8');
    expect(rows[1]).toHaveTextContent('Bhayandar');
  });

  it('shows the chain average over the scoreable branches only', async () => {
    render(<GroupOperations />);
    await openCompliance();
    expect(await screen.findByTestId('chain-rate')).toHaveTextContent('70%');
    expect(screen.getByTestId('chain-rate')).toHaveTextContent(/2 of 4/);
  });

  it('a failed branch says so, and is not shown as the worst performer', async () => {
    render(<GroupOperations />);
    await openCompliance();
    const row = await screen.findByTestId('branch-unscored-b');
    expect(row).toHaveTextContent(/could not be read/i);
    expect(row).not.toHaveTextContent('0%');
  });

  it('a branch not using Operations says so, and is not shown as 0%', async () => {
    render(<GroupOperations />);
    await openCompliance();
    const row = await screen.findByTestId('branch-unscored-c');
    expect(row).toHaveTextContent(/not using operations/i);
    expect(row).not.toHaveTextContent('0%');
  });

  it('drilling into a branch renders the same report the outlet tab uses', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    render(<GroupOperations />);
    await openCompliance();
    await userEvent.click(await screen.findByRole('button', { name: /open Bhayandar/i }));
    // ComplianceReport's own test ids — proof it is the shared component and
    // not a second, drifting implementation.
    expect(await screen.findByTestId('never-fired')).toHaveTextContent('3');
    expect(screen.getByTestId('people')).toBeInTheDocument();
  });
});
