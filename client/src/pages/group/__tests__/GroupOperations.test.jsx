import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within, waitFor } from '@testing-library/react';

vi.mock('../../../api/group.js', () => ({
  listGroupTasks: vi.fn(),
  createGroupTask: vi.fn(),
  getGroupCompliance: vi.fn(),
  listGroupAwards: vi.fn(),
  listBranchStaff: vi.fn(),
  reviewGroupTask: vi.fn(),
  updateGroupTask: vi.fn(),
  createGroupAward: vi.fn(),
  getGroupMe: vi.fn(),
}));

// The People / Rules / Decisions panels have their own suites; here only that the tabs mount
// them, with the right scope and write access.
vi.mock('../../../api/opsIncentives.js', () => ({ listOpsCases: vi.fn() }));
vi.mock('../../../components/ops/PeopleReport.jsx', () => ({ default: () => <div data-testid="people-panel" /> }));
vi.mock('../../../components/ops/RuleBuilder.jsx', () => ({
  default: ({ scope, canWrite }) => <div data-testid="rules-panel" data-write={String(canWrite)} data-scoped={String(Boolean(scope?.restaurantId))} />,
}));
vi.mock('../../../components/ops/CaseList.jsx', () => ({
  default: ({ canReverse, canDecide }) => <div data-testid="decisions-panel" data-reverse={String(canReverse)} data-decide={String(canDecide)} />,
}));

import { listOpsCases } from '../../../api/opsIncentives.js';
import { listGroupTasks, getGroupCompliance, listGroupAwards, listBranchStaff, createGroupTask, reviewGroupTask, getGroupMe } from '../../../api/group.js';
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
  listGroupAwards.mockResolvedValue({ branches: [], total: 0 });
  listBranchStaff.mockResolvedValue({ staff: [] });
  createGroupTask.mockResolvedValue({ task: {} });
  reviewGroupTask.mockResolvedValue({ task: {} });
  getGroupMe.mockResolvedValue({ branches: payload.branches.map((b) => ({ restaurantId: b.restaurantId, name: b.name })) });
  listOpsCases.mockResolvedValue({ cases: [], pendingCount: 0 });
});

describe('GroupOperations — People, Rules, Decisions', () => {
  const open = async (name) => {
    const { default: userEvent } = await import('@testing-library/user-event');
    await userEvent.click(screen.getByRole('button', { name }));
  };

  it('each tab mounts its component', async () => {
    render(<GroupOperations />);
    await screen.findByText('Bhayandar');
    await open(/^people/i);
    expect(screen.getByTestId('people-panel')).toBeInTheDocument();
    await open(/^rules/i);
    expect(screen.getByTestId('rules-panel')).toBeInTheDocument();
    await open(/^decisions/i);
    expect(screen.getByTestId('decisions-panel')).toBeInTheDocument();
  });

  it('is read-only without the full operations grant', async () => {
    getGroupMe.mockResolvedValue({ tier: 'member', member: { permissions: ['operations:view'] }, branches: [] });
    render(<GroupOperations />);
    await screen.findByText('Bhayandar');
    await open(/^rules/i);
    await waitFor(() => expect(screen.getByTestId('rules-panel')).toHaveAttribute('data-write', 'false'));
    await open(/^decisions/i);
    expect(screen.getByTestId('decisions-panel')).toHaveAttribute('data-reverse', 'false');
    expect(screen.getByTestId('decisions-panel')).toHaveAttribute('data-decide', 'false');
  });

  it('writes with the full operations grant, or as chain owner', async () => {
    getGroupMe.mockResolvedValue({ tier: 'member', member: { permissions: ['operations'] }, branches: [] });
    const { unmount } = render(<GroupOperations />);
    await screen.findByText('Bhayandar');
    await open(/^rules/i);
    await waitFor(() => expect(screen.getByTestId('rules-panel')).toHaveAttribute('data-write', 'true'));
    unmount();
    getGroupMe.mockResolvedValue({ tier: 'owner', member: null, branches: [] });
    render(<GroupOperations />);
    await screen.findByText('Bhayandar');
    await open(/^rules/i);
    await waitFor(() => expect(screen.getByTestId('rules-panel')).toHaveAttribute('data-write', 'true'));
  });

  it('the Decisions tab carries the pending count as a badge, read on arrival', async () => {
    listOpsCases.mockResolvedValue({ cases: [], pendingCount: 3 });
    render(<GroupOperations />);
    expect(await screen.findByTestId('decisions-badge')).toHaveTextContent('3');
    expect(listOpsCases).toHaveBeenCalledWith({}, { status: 'pending' });
  });

  it('no badge when nothing is waiting', async () => {
    render(<GroupOperations />);
    await screen.findByText('Bhayandar');
    expect(screen.queryByTestId('decisions-badge')).toBeNull();
  });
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

describe('GroupOperations — awards', () => {
  const openBranch = async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    render(<GroupOperations />);
    await userEvent.click(await screen.findByRole('button', { name: /compliance/i }));
    await userEvent.click(await screen.findByRole('button', { name: /open Bhayandar/i }));
    return userEvent;
  };

  it('marks only the awards belonging to the branch being viewed', async () => {
    // Two branches, two awards, one of them Bhayandar's — a filter that
    // ignored restaurantId would mark somebody in the wrong outlet.
    listGroupAwards.mockResolvedValue({
      total: 2,
      branches: [
        { restaurantId: 'a', name: 'Bhayandar', error: null, awards: [{ _id: 'w1', restaurantId: 'a', staffId: 'p1', staffName: 'Ramesh' }] },
        // DELIBERATELY the same staffId as Priya in Bhayandar. Real ObjectIds
        // never collide across outlets, so this fixture is unrealistic on
        // purpose: it is the ONLY thing the restaurantId filter guards
        // against, and defence-in-depth that no test can fail is
        // indistinguishable from no defence at all.
        { restaurantId: 'd', name: 'Borivali', error: null, awards: [{ _id: 'w2', restaurantId: 'd', staffId: 'p2', staffName: 'A different Priya' }] },
      ],
    });
    getGroupCompliance.mockResolvedValue({
      ...compliancePayload,
      branches: compliancePayload.branches.map((b) => (b.restaurantId !== 'a' ? b : {
        ...b,
        report: {
          ...b.report,
          people: [
            { staffId: 'p1', name: 'Ramesh', owed: 10, done: 9, rate: 90, missed: [] },
            { staffId: 'p2', name: 'Priya', owed: 4, done: 2, rate: 50, missed: [] },
          ],
        },
      })),
    });

    await openBranch();
    const people = await screen.findByTestId('people');
    // Ramesh holds Bhayandar's award; Priya does not, so exactly one Award
    // button remains. Borivali's award must not mark anybody here.
    // Ramesh holds Bhayandar's award. Priya must NOT be marked by Borivali's,
    // so exactly one 'Awarded' badge and exactly one Award button remain.
    expect(within(people).getAllByText(/awarded/i)).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: /^award$/i })).toHaveLength(1);
  });
});

describe('GroupOperations — naming a person in a branch', () => {
  const openComposer = async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    render(<GroupOperations />);
    await userEvent.click(await screen.findByRole('button', { name: /new task/i }));
    return userEvent;
  };

  it('offers only roles until a branch is chosen', async () => {
    await openComposer();
    const who = screen.getByLabelText(/who\?/i);
    expect(within(who).getByRole('option', { name: 'Kitchen' })).toBeInTheDocument();
    expect(listBranchStaff).not.toHaveBeenCalled();
    expect(screen.getByText(/choose a branch first/i)).toBeInTheDocument();
  });

  it("loads that branch's people once a branch is picked", async () => {
    listBranchStaff.mockResolvedValue({ staff: [
      { _id: 's1', name: 'Rajesh Kumar', role: 'kitchen' },
      { _id: 's2', name: 'Priya Sharma', role: 'manager' },
    ] });
    const userEvent = await openComposer();
    await userEvent.selectOptions(screen.getByLabelText(/which branch/i), 'a');

    const who = await screen.findByLabelText(/who\?/i);
    expect(within(who).getByRole('option', { name: 'Rajesh Kumar' })).toBeInTheDocument();
    expect(listBranchStaff).toHaveBeenCalledWith('a');
  });

  it('sends a staff assignee, not a role, when a person is chosen', async () => {
    listBranchStaff.mockResolvedValue({ staff: [{ _id: 's1', name: 'Rajesh Kumar', role: 'kitchen' }] });
    const userEvent = await openComposer();
    await userEvent.selectOptions(screen.getByLabelText(/which branch/i), 'a');
    await userEvent.type(screen.getByLabelText(/what needs doing/i), 'Fix the signage');
    await userEvent.selectOptions(await screen.findByLabelText(/who\?/i), 'staff:s1');
    await userEvent.click(screen.getByRole('button', { name: /assign it/i }));

    expect(createGroupTask).toHaveBeenCalledOnce();
    expect(createGroupTask.mock.calls[0][0].assignee).toEqual({ kind: 'staff', staffId: 's1' });
  });

  it('never carries a person across a branch change', async () => {
    // A staffId belongs to ONE outlet. Keeping the selection after switching
    // branches would name somebody who does not work there — and the server
    // would (correctly) refuse it, which reads as a broken form.
    listBranchStaff.mockResolvedValue({ staff: [{ _id: 's1', name: 'Rajesh Kumar', role: 'kitchen' }] });
    const userEvent = await openComposer();
    await userEvent.selectOptions(screen.getByLabelText(/which branch/i), 'a');
    await userEvent.selectOptions(await screen.findByLabelText(/who\?/i), 'staff:s1');

    listBranchStaff.mockResolvedValue({ staff: [] });
    await userEvent.selectOptions(screen.getByLabelText(/which branch/i), 'd');
    expect(await screen.findByLabelText(/who\?/i)).toHaveValue('');
  });
});

describe('GroupOperations — All outlets (9T-11)', () => {
  const openComposer = async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    render(<GroupOperations />);
    await userEvent.click(await screen.findByRole('button', { name: /new task/i }));
    return userEvent;
  };

  it('offers an All outlets choice and creates one task per branch', async () => {
    const userEvent = await openComposer();
    await userEvent.selectOptions(screen.getByLabelText(/which branch/i), '__all__');
    await userEvent.type(screen.getByLabelText(/what needs doing/i), 'Clean the chiller');
    await userEvent.selectOptions(screen.getByLabelText(/who\?/i), 'role:kitchen');
    await userEvent.click(screen.getByRole('button', { name: /assign it/i }));

    expect(createGroupTask).toHaveBeenCalledTimes(4);
    const rids = createGroupTask.mock.calls.map((c) => c[0].restaurantId);
    expect(rids).toEqual(['a', 'b', 'c', 'd']);
    for (const [body] of createGroupTask.mock.calls) {
      expect(body.assignee).toEqual({ kind: 'role', role: 'kitchen' });
      expect(body.restaurantIds).toBeUndefined();
    }
  });

  it('never loads one branch\'s people for All outlets', async () => {
    const userEvent = await openComposer();
    await userEvent.selectOptions(screen.getByLabelText(/which branch/i), '__all__');
    expect(listBranchStaff).not.toHaveBeenCalled();
    expect(screen.getByText(/to name a person, choose one branch/i)).toBeInTheDocument();
  });

  it('names the outlets that refused, without hiding the ones that took it', async () => {
    createGroupTask.mockImplementation(({ restaurantId }) => (restaurantId === 'c'
      ? Promise.reject({ response: { data: { error: 'That branch does not have Operations turned on yet.' } } })
      : Promise.resolve({ task: {} })));
    const userEvent = await openComposer();
    await userEvent.selectOptions(screen.getByLabelText(/which branch/i), '__all__');
    await userEvent.type(screen.getByLabelText(/what needs doing/i), 'Clean the chiller');
    await userEvent.selectOptions(screen.getByLabelText(/who\?/i), 'role:manager');
    await userEvent.click(screen.getByRole('button', { name: /assign it/i }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Assigned to 3 of 4 outlets');
    expect(alert).toHaveTextContent('Kandivali (That branch does not have Operations turned on yet.)');
  });
});

describe('GroupOperations — reviewing a branch task from head office', () => {
  const submitted = {
    date: '2026-08-16', totalTasks: 1,
    branches: [
      { restaurantId: 'a', name: 'Bhayandar', error: null, notEnabled: false, tasks: [{
        _id: 't1', title: 'Deep clean the fryer', status: 'submitted', proof: 'photo',
        assignee: { kind: 'role', role: 'kitchen' },
        submittedBy: { name: 'Rajesh Kumar' }, photoUrls: ['https://x/1.jpg'],
        history: [
          { at: new Date('2026-08-16T09:00:00Z').toISOString(), actor: { kind: 'system', name: 'Schedule' }, action: 'created' },
          { at: new Date('2026-08-16T18:00:00Z').toISOString(), actor: { kind: 'staff', name: 'Rajesh Kumar' }, action: 'submitted' },
        ],
      }] },
      { restaurantId: 'd', name: 'Borivali', error: null, notEnabled: false, tasks: [] },
    ],
  };

  it('shows the full task, not just its title', async () => {
    listGroupTasks.mockResolvedValue(submitted);
    render(<GroupOperations />);
    expect(await screen.findByText('Deep clean the fryer')).toBeInTheDocument();
    expect(screen.getByText(/handed in by rajesh kumar/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /view photo/i })).toBeInTheDocument();
  });

  it('lets head office accept or send it back', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    listGroupTasks.mockResolvedValue(submitted);
    render(<GroupOperations />);
    await screen.findByText('Deep clean the fryer');

    // Sending back with no reason is refused, same as at the outlet.
    await userEvent.click(screen.getByRole('button', { name: /send back/i }));
    expect(reviewGroupTask).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent(/what is wrong/i);

    await userEvent.type(screen.getByLabelText(/reason/i), 'Missed the back panel');
    await userEvent.click(screen.getByRole('button', { name: /send back/i }));
    expect(reviewGroupTask).toHaveBeenCalledWith('t1', { action: 'flag', reason: 'Missed the back panel' });
  });

  it('offers head office no way to hand the work in themselves', async () => {
    // A COO pressing Mark done would put a name on the record that did not do
    // the work. TaskList only shows it for open/flagged tasks; this asserts
    // the submitted one has none.
    listGroupTasks.mockResolvedValue(submitted);
    render(<GroupOperations />);
    await screen.findByText('Deep clean the fryer');
    expect(screen.queryByRole('button', { name: /mark done/i })).not.toBeInTheDocument();
  });

  it('exposes the timeline from the chain screen too', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    listGroupTasks.mockResolvedValue(submitted);
    render(<GroupOperations />);
    await screen.findByText('Deep clean the fryer');
    await userEvent.click(screen.getByRole('button', { name: /^history$/i }));
    expect(within(screen.getByRole('list', { name: /history/i })).getByText(/schedule/i)).toBeInTheDocument();
  });
});
