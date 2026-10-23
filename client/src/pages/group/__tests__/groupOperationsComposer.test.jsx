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

const payload = {
  date: '2026-08-16', totalTasks: 0,
  branches: [
    { restaurantId: 'a', name: 'Bhayandar', error: null, notEnabled: false, tasks: [] },
    { restaurantId: 'd', name: 'Borivali', error: null, notEnabled: false, tasks: [] },
  ],
};

beforeEach(() => {
  vi.clearAllMocks();
  listGroupTasks.mockResolvedValue(payload);
  getGroupCompliance.mockResolvedValue({ from: '2026-07-20', to: '2026-08-18', chainRate: null, scoredCount: 0, branches: [] });
  listGroupAwards.mockResolvedValue({ branches: [], total: 0 });
  listBranchStaff.mockResolvedValue({ staff: [{ _id: 's1', name: 'Rajesh Kumar', role: 'kitchen' }] });
  createGroupTask.mockResolvedValue({ task: {} });
  reviewGroupTask.mockResolvedValue({ task: {} });
  getGroupMe.mockResolvedValue({ branches: payload.branches.map((b) => ({ restaurantId: b.restaurantId, name: b.name })) });
  listOpsCases.mockResolvedValue({ cases: [], pendingCount: 0 });
});

const openComposer = async () => {
  const { default: userEvent } = await import('@testing-library/user-event');
  render(<GroupOperations />);
  await userEvent.click(await screen.findByRole('button', { name: /new task/i }));
  return userEvent;
};

describe('Composer "Who?" picker', () => {
  it('starts empty on the placeholder, with People listed before Roles', async () => {
    const userEvent = await openComposer();
    await userEvent.selectOptions(screen.getByLabelText(/which branch/i), 'a');
    const who = await screen.findByLabelText(/who\?/i);
    await within(who).findByRole('option', { name: 'Rajesh Kumar' });
    expect(who).toHaveValue('');
    expect(within(who).getByRole('option', { name: 'Choose a person or role' })).toHaveValue('');
    const groups = Array.from(who.querySelectorAll('optgroup')).map((g) => g.label);
    expect(groups).toEqual(['People', 'Roles']);
  });

  it('refuses to submit with nothing chosen', async () => {
    const userEvent = await openComposer();
    await userEvent.selectOptions(screen.getByLabelText(/which branch/i), 'a');
    await userEvent.type(screen.getByLabelText(/what needs doing/i), 'Fix the signage');
    await userEvent.click(screen.getByRole('button', { name: /assign it/i }));
    expect(createGroupTask).not.toHaveBeenCalled();
    expect(await screen.findByRole('alert')).toHaveTextContent('Choose who this is for.');
  });

  it('still sends a role assignee once a role is chosen', async () => {
    const userEvent = await openComposer();
    await userEvent.selectOptions(screen.getByLabelText(/which branch/i), 'a');
    await userEvent.type(screen.getByLabelText(/what needs doing/i), 'Fix the signage');
    await userEvent.selectOptions(screen.getByLabelText(/who\?/i), 'role:manager');
    await userEvent.click(screen.getByRole('button', { name: /assign it/i }));
    expect(createGroupTask.mock.calls[0][0].assignee).toEqual({ kind: 'role', role: 'manager' });
  });

  it('with All outlets, hints that a person needs one branch and requires a choice', async () => {
    const userEvent = await openComposer();
    await userEvent.selectOptions(screen.getByLabelText(/which branch/i), '__all__');
    expect(screen.getByText('To name a person, choose one branch.')).toBeInTheDocument();
    expect(screen.getByLabelText(/who\?/i)).toHaveValue('');
    await userEvent.type(screen.getByLabelText(/what needs doing/i), 'Clean the chiller');
    await userEvent.click(screen.getByRole('button', { name: /assign it/i }));
    expect(createGroupTask).not.toHaveBeenCalled();
    expect(await screen.findByRole('alert')).toHaveTextContent('Choose who this is for.');
  });
});
