import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('../../../api/ops.js', () => ({
  listOpsProcesses: vi.fn(),
  createOpsProcess: vi.fn(),
  updateOpsProcess: vi.fn(),
  deleteOpsProcess: vi.fn(),
}));

import { listOpsProcesses, createOpsProcess, updateOpsProcess } from '../../../api/ops.js';
import OpsBuilder from '../OpsBuilder.jsx';

const PROCESS = {
  _id: 'p1', name: 'Daily operations', isActive: true,
  tasks: [{ _id: 't1', label: 'Opening photo', phase: 'opening', proof: 'photo', recurrence: { kind: 'daily' }, assignee: { kind: 'role', role: 'supervisor' } }],
};

beforeEach(() => {
  vi.clearAllMocks();
  listOpsProcesses.mockResolvedValue({ processes: [PROCESS] });
  createOpsProcess.mockResolvedValue({ process: PROCESS });
  updateOpsProcess.mockResolvedValue({ process: PROCESS });
});

describe('OpsBuilder', () => {
  it('lists the existing processes and their tasks', async () => {
    render(<OpsBuilder restaurantId="r1" />);
    expect(await screen.findByText('Daily operations')).toBeInTheDocument();
    expect(screen.getByDisplayValue('Opening photo')).toBeInTheDocument();
  });

  it('creates a process', async () => {
    const user = userEvent.setup();
    render(<OpsBuilder restaurantId="r1" />);
    await user.click(await screen.findByRole('button', { name: /new process/i }));
    await user.type(screen.getByLabelText(/process name/i), 'Weekly deep clean');
    await user.click(screen.getByRole('button', { name: /^create$/i }));
    await waitFor(() => expect(createOpsProcess).toHaveBeenCalledWith('r1',
      expect.objectContaining({ name: 'Weekly deep clean' })));
  });

  it('sends the whole task list on save, so a deleted row is really deleted', async () => {
    const user = userEvent.setup();
    render(<OpsBuilder restaurantId="r1" />);
    await user.click(await screen.findByRole('button', { name: /remove opening photo/i }));
    await user.click(screen.getByRole('button', { name: /save daily operations/i }));
    await waitFor(() => expect(updateOpsProcess).toHaveBeenCalledWith('r1', 'p1',
      expect.objectContaining({ tasks: [] })));
  });

  it('lets a task be assigned to a role or a named person', async () => {
    render(<OpsBuilder restaurantId="r1" />);
    await screen.findByDisplayValue('Opening photo');
    const assignee = screen.getByLabelText(/assign opening photo to/i);
    const values = Array.from(assignee.querySelectorAll('option')).map((o) => o.value);
    expect(values).toEqual(expect.arrayContaining(['role:supervisor', 'role:kitchen']));
  });

  it('marks a task fed by a system signal as not hand-ticked', async () => {
    listOpsProcesses.mockResolvedValue({ processes: [{
      ...PROCESS,
      tasks: [{ ...PROCESS.tasks[0], label: 'Stock checked', autoSource: 'stock_submitted' }],
    }] });
    render(<OpsBuilder restaurantId="r1" />);
    expect(await screen.findByText(/ticked by the system/i)).toBeInTheDocument();
  });
});

// ADDITIONS beyond the brief (task-8 conversation instructions, not the
// brief itself): the two follow-on tests the review explicitly asked for,
// each with its own bite test recorded in task-8-report.md.
describe('OpsBuilder — the landmine (task-8 review)', () => {
  // "Write a test that fails if `_id` is dropped on save — a fixture task
  // with a known `_id`, saved unchanged, asserting the outgoing payload
  // still carries it." A single-task fixture is not enough here: with only
  // one task, "send tasks unchanged" and "send tasks including their `_id`"
  // are the same array by construction. TWO known tasks make `_id`
  // round-tripping something the assertion actually depends on — dropping
  // `_id` from either one changes what gets asserted.
  const TWO_TASK_PROCESS = {
    _id: 'p2', name: 'Two task process', isActive: true,
    tasks: [
      { _id: 'ta', label: 'Task A', phase: 'opening', proof: 'none', recurrence: { kind: 'daily' }, assignee: { kind: 'role', role: 'manager' } },
      { _id: 'tb', label: 'Task B', phase: 'closing', proof: 'note', recurrence: { kind: 'daily' }, assignee: { kind: 'role', role: 'cashier' } },
    ],
  };

  it('round-trips every existing task\'s _id unchanged on an untouched save', async () => {
    listOpsProcesses.mockResolvedValue({ processes: [TWO_TASK_PROCESS] });
    const user = userEvent.setup();
    render(<OpsBuilder restaurantId="r1" />);
    await screen.findByDisplayValue('Task A');
    await user.click(screen.getByRole('button', { name: /save two task process/i }));
    await waitFor(() => expect(updateOpsProcess).toHaveBeenCalledWith('r1', 'p2', expect.objectContaining({
      tasks: expect.arrayContaining([
        expect.objectContaining({ _id: 'ta', label: 'Task A' }),
        expect.objectContaining({ _id: 'tb', label: 'Task B' }),
      ]),
    })));
  });

  // "A select silently rewrites data when its value is not among its
  // options." A task assigned to `role: 'custom'` (offered nowhere in the
  // six-role picker) must still render as itself and round-trip unchanged —
  // not silently coerce to whatever option happens to be first.
  const CUSTOM_ROLE_PROCESS = {
    _id: 'p3', name: 'Custom role process', isActive: true,
    tasks: [
      { _id: 'tc', label: 'Odd job', phase: 'during', proof: 'none', recurrence: { kind: 'daily' }, assignee: { kind: 'role', role: 'custom' } },
    ],
  };

  it('renders an assignee value the picker does not list, instead of dropping it', async () => {
    listOpsProcesses.mockResolvedValue({ processes: [CUSTOM_ROLE_PROCESS] });
    const user = userEvent.setup();
    render(<OpsBuilder restaurantId="r1" />);
    await screen.findByDisplayValue('Odd job');
    const assignee = screen.getByLabelText(/assign odd job to/i);
    // The select's own committed value must still be the unlisted one — if no
    // <option> carries it, a browser select's `.value` reads back as '' (the
    // HTML spec's behaviour for "no matching option"), not the picker's
    // first listed role. Reading '' here is exactly the silent-rewrite this
    // guards against.
    expect(assignee.value).toBe('role:custom');
    expect(assignee.querySelector('option[value="role:custom"]')).not.toBeNull();

    await user.click(screen.getByRole('button', { name: /save custom role process/i }));
    await waitFor(() => expect(updateOpsProcess).toHaveBeenCalledWith('r1', 'p3', expect.objectContaining({
      tasks: [expect.objectContaining({ _id: 'tc', assignee: { kind: 'role', role: 'custom' } })],
    })));
  });
});
