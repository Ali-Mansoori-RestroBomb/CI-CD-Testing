import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('../../../api/ops.js', () => ({
  listOpsProcesses: vi.fn(),
  createOpsProcess: vi.fn(),
  updateOpsProcess: vi.fn(),
  deleteOpsProcess: vi.fn(),
}));
// ADDED (task-8 review round 2, Important 3): the brief's own test file never
// mocked this, so `staff` was always `[]` and the "Team member" optgroup
// never rendered during any test — "lets a task be assigned to a role or a
// named person" was asserting only the role half of its own name. A real
// resolved person is required for that assertion to mean anything.
vi.mock('../../../api/staff.js', () => ({
  listStaffNames: vi.fn(),
}));

import { listOpsProcesses, createOpsProcess, updateOpsProcess, deleteOpsProcess } from '../../../api/ops.js';
import { listStaffNames } from '../../../api/staff.js';
import OpsBuilder from '../OpsBuilder.jsx';

// Same three keys DEFAULT_CATEGORIES uses server-side (opsCategory.service.js)
// — every fixture below reuses this set so a task's `category` always names
// a real section. Safe to share the same array literal across fixtures:
// CategoryEditor/OpsBuilder never mutate a `categories` array in place, only
// ever replace it wholesale with a new one.
const DEFAULT_CATEGORIES = [
  { key: 'opening', label: 'Opening', order: 0 },
  { key: 'during', label: 'During the day', order: 1 },
  { key: 'closing', label: 'Closing', order: 2 },
];

const PROCESS = {
  _id: 'p1', name: 'Daily operations', isActive: true,
  categories: DEFAULT_CATEGORIES,
  tasks: [{ _id: 't1', label: 'Opening photo', category: 'opening', proof: 'photo', recurrence: { kind: 'daily' }, assignee: { kind: 'role', role: 'supervisor' } }],
};

beforeEach(() => {
  vi.clearAllMocks();
  listOpsProcesses.mockResolvedValue({ processes: [PROCESS] });
  createOpsProcess.mockResolvedValue({ process: PROCESS });
  updateOpsProcess.mockResolvedValue({ process: PROCESS });
  deleteOpsProcess.mockResolvedValue({ ok: true });
  // listStaffNames returns the raw axios response (see client/src/api/staff.js
  // and BogusPunchSheet.jsx's own `.then(({ data }) => …)`), not `.data`
  // already unwrapped — matching that shape here, not inventing a new one.
  listStaffNames.mockResolvedValue({ data: [{ _id: 's1', name: 'Priya', role: 'cashier' }] });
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
    // FIXED (task-8 review round 2, Important 3): `listStaffNames` is now
    // mocked with a real person (`beforeEach` above) — before this fix
    // `staff` was always `[]`, so 'staff:s1' could never appear here and the
    // named-person half of this test's own name went unchecked. Verified by
    // mutation: wrapping the "Team member" optgroup in `false &&` left this
    // assertion (as it was written before) green; it now fails under the
    // same mutation — see task-8-report.md's round-2 section.
    await waitFor(() => {
      const values = Array.from(assignee.querySelectorAll('option')).map((o) => o.value);
      expect(values).toEqual(expect.arrayContaining(['role:supervisor', 'role:kitchen', 'staff:s1']));
    });
  });

  it('marks a task fed by a system signal as not hand-ticked', async () => {
    listOpsProcesses.mockResolvedValue({ processes: [{
      ...PROCESS,
      tasks: [{ ...PROCESS.tasks[0], label: 'Stock checked', autoSource: 'stock_submitted' }],
    }] });
    render(<OpsBuilder restaurantId="r1" />);
    expect(await screen.findByText(/ticked by the system/i)).toBeInTheDocument();
    // FIXED (task-8 review round 2, Important 3): the copy alone was the
    // whole assertion before this — deleting `disabled={!!task.autoSource}`
    // left the original version green. Proof is meaningless when no one
    // taps the task by hand, so the control has to actually be disabled,
    // not just captioned as if it were.
    expect(screen.getByLabelText(/proof for stock checked/i)).toBeDisabled();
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
    categories: DEFAULT_CATEGORIES,
    tasks: [
      { _id: 'ta', label: 'Task A', category: 'opening', proof: 'none', recurrence: { kind: 'daily' }, assignee: { kind: 'role', role: 'manager' } },
      { _id: 'tb', label: 'Task B', category: 'closing', proof: 'note', recurrence: { kind: 'daily' }, assignee: { kind: 'role', role: 'cashier' } },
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
    categories: DEFAULT_CATEGORIES,
    tasks: [
      { _id: 'tc', label: 'Odd job', category: 'during', proof: 'none', recurrence: { kind: 'daily' }, assignee: { kind: 'role', role: 'custom' } },
    ],
  };

  it('renders an assignee value the picker does not list, instead of dropping it', async () => {
    listOpsProcesses.mockResolvedValue({ processes: [CUSTOM_ROLE_PROCESS] });
    const user = userEvent.setup();
    render(<OpsBuilder restaurantId="r1" />);
    await screen.findByDisplayValue('Odd job');
    const assignee = screen.getByLabelText(/assign odd job to/i);
    // CORRECTED (task-8 review round 3, point C — this was the third stale
    // copy of the claim fixed in OpsBuilder.jsx's TaskRow docblock, round 2
    // Minor 11): the risk here is DISPLAY, not data. React never fires
    // `onChange` on its own, so a `<select>` whose value matches no
    // `<option>` cannot change `task.assignee` in state — the save payload
    // asserted below is unaffected regardless of what the control shows. Per
    // the HTML spec, a `<select>` with no matching `<option>` should report
    // `selectedIndex = -1` (`.value` reads back as `''`); this suite's own
    // environment (happy-dom) instead falls back to showing the FIRST listed
    // option (`'role:manager'`) — that specific, environment-observed
    // behaviour is what the round-1 bite test for this guard actually
    // reproduced (task-8-report.md), not `''`. Either way, a mismatched
    // value is a control that lies about what the row holds — reason enough
    // to render the real value as an extra option, just not the "silent data
    // rewrite" the original version of this comment (and the report) wrongly
    // claimed.
    expect(assignee.value).toBe('role:custom');
    expect(assignee.querySelector('option[value="role:custom"]')).not.toBeNull();

    await user.click(screen.getByRole('button', { name: /save custom role process/i }));
    await waitFor(() => expect(updateOpsProcess).toHaveBeenCalledWith('r1', 'p3', expect.objectContaining({
      tasks: [expect.objectContaining({ _id: 'tc', assignee: { kind: 'role', role: 'custom' } })],
    })));
  });
});

// ADDITIONS beyond the brief — task-8 review round 2, Important 4 and 6.
describe('OpsBuilder — order and the Add-task path (task-8 review round 2)', () => {
  // Important 4: `order` round-trips (`taskToPayload`'s `order: t.order ?? i`)
  // but nothing guarded it — `order: i` (the array position, recomputed at
  // save time) left every existing test green, because no fixture anywhere
  // carried an `order` that disagreed with its own position in the array.
  // Two tasks whose `order` is deliberately NOT their array index make that
  // distinction something an assertion can actually depend on.
  const OUT_OF_ORDER_PROCESS = {
    _id: 'p4', name: 'Order process', isActive: true,
    categories: DEFAULT_CATEGORIES,
    tasks: [
      { _id: 'x1', label: 'First by position', category: 'opening', proof: 'none', order: 5, recurrence: { kind: 'daily' }, assignee: { kind: 'role', role: 'manager' } },
      { _id: 'x2', label: 'Second by position', category: 'closing', proof: 'none', order: 2, recurrence: { kind: 'daily' }, assignee: { kind: 'role', role: 'manager' } },
    ],
  };

  it("round-trips each existing task's order unchanged, not its array position", async () => {
    listOpsProcesses.mockResolvedValue({ processes: [OUT_OF_ORDER_PROCESS] });
    const user = userEvent.setup();
    render(<OpsBuilder restaurantId="r1" />);
    await screen.findByDisplayValue('First by position');
    await user.click(screen.getByRole('button', { name: /save order process/i }));
    await waitFor(() => expect(updateOpsProcess).toHaveBeenCalledWith('r1', 'p4', expect.objectContaining({
      tasks: expect.arrayContaining([
        expect.objectContaining({ _id: 'x1', order: 5 }),
        expect.objectContaining({ _id: 'x2', order: 2 }),
      ]),
    })));
  });

  // Important 6 (the reviewer's own correction of the Step-8 coupling point):
  // `filter(t => t._id)` does not resurrect a removed row here — it drops a
  // NEWLY ADDED one, which has no `_id` yet. That is splice-independent (it
  // doesn't depend on how Remove is implemented) and it's the first bug an
  // owner would actually hit: type a new task, hit Save, and it silently
  // never reaches the server. The tombstone-based Step-8 test cannot catch
  // this — this one does.
  it('keeps a newly added task in the save payload alongside an existing one', async () => {
    const user = userEvent.setup();
    render(<OpsBuilder restaurantId="r1" />);
    await screen.findByDisplayValue('Opening photo');
    await user.click(screen.getByRole('button', { name: /add task/i }));
    // Two inputs now share the accessible name "Task" (the existing row and
    // the fresh blank one) — DOM order follows array order, so the new row
    // (appended) is the last match.
    const taskInputs = screen.getAllByLabelText(/^task$/i);
    await user.type(taskInputs[taskInputs.length - 1], 'Wipe counters');
    await user.click(screen.getByRole('button', { name: /save daily operations/i }));
    await waitFor(() => expect(updateOpsProcess).toHaveBeenCalledWith('r1', 'p1', expect.objectContaining({
      tasks: expect.arrayContaining([
        expect.objectContaining({ _id: 't1', label: 'Opening photo' }),
        expect.objectContaining({ label: 'Wipe counters' }),
      ]),
    })));
    // The new task must not have grown an `_id` from nowhere.
    const call = updateOpsProcess.mock.calls.find((c) => c[1] === 'p1');
    const newTaskSent = call[2].tasks.find((t) => t.label === 'Wipe counters');
    expect(newTaskSent._id).toBeUndefined();
    // task-5: a freshly added task needs SOME category the instant it exists
    // (the server requires one) — the process's own first section by
    // display order, not the deprecated fixed 'opening'.
    expect(newTaskSent.category).toBe('opening');
  });

  it('deletes a process', async () => {
    const user = userEvent.setup();
    render(<OpsBuilder restaurantId="r1" />);
    await screen.findByText('Daily operations');
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    await user.click(screen.getByRole('button', { name: /delete daily operations/i }));
    await waitFor(() => expect(deleteOpsProcess).toHaveBeenCalledWith('r1', 'p1'));
    await waitFor(() => expect(screen.queryByText('Daily operations')).toBeNull());
  });
});

// task-5: managing categories in the builder. THE BROKEN STATE THIS TASK
// FIXES — before this task, OpsBuilder.jsx still sent `phase` on every task,
// and the server (task 3) refuses that with a 400: saving ANY process from
// this UI was broken. Every test above already exercises the fixed shape
// (`category`, not `phase`); this block covers CategoryEditor's own
// integration into OpsBuilder — the Section picker sourced from THIS
// process's categories, and the save payload carrying `categories` alongside
// `tasks`, both replaced wholesale in the same request.
describe('OpsBuilder — sections (task-5)', () => {
  it("the task row's Section picker is populated from this process's own categories, not a fixed list", async () => {
    render(<OpsBuilder restaurantId="r1" />);
    await screen.findByDisplayValue('Opening photo');
    const section = screen.getByLabelText(/section for opening photo/i);
    const values = Array.from(section.querySelectorAll('option')).map((o) => o.value);
    expect(values).toEqual(['opening', 'during', 'closing']);
    expect(section.value).toBe('opening');
  });

  // THE LANDMINE ITSELF, exercised end to end through the real component
  // tree (CategoryEditor rendered inside OpsBuilder), not just CategoryEditor
  // in isolation: renaming a section in the builder and hitting Save must
  // send that section's ORIGINAL key with its NEW label — and the task that
  // was already in it must still resolve to that same key. This is the
  // assertion that fails if `categoryToPayload` (or CategoryEditor itself)
  // ever drops `key` on a round trip — see the bite test in task-5-report.md
  // for the mutation that was run against this exact test.
  it('renaming a section on save keeps its key, and the task already in it still resolves to that key', async () => {
    const user = userEvent.setup();
    render(<OpsBuilder restaurantId="r1" />);
    await screen.findByDisplayValue('Opening photo');
    const sectionNameInputs = screen.getAllByLabelText(/section name/i);
    // Row order follows `order` (0, 1, 2) — Opening is first.
    fireEvent.change(sectionNameInputs[0], { target: { value: 'Morning setup' } });
    await user.click(screen.getByRole('button', { name: /save daily operations/i }));
    await waitFor(() => expect(updateOpsProcess).toHaveBeenCalledWith('r1', 'p1', expect.objectContaining({
      categories: [
        expect.objectContaining({ key: 'opening', label: 'Morning setup', order: 0 }),
        expect.objectContaining({ key: 'during', label: 'During the day', order: 1 }),
        expect.objectContaining({ key: 'closing', label: 'Closing', order: 2 }),
      ],
      tasks: expect.arrayContaining([
        expect.objectContaining({ _id: 't1', category: 'opening' }),
      ]),
    })));
  });

  it('adding a section in the builder and saving sends it with a generated key', async () => {
    const user = userEvent.setup();
    render(<OpsBuilder restaurantId="r1" />);
    await screen.findByDisplayValue('Opening photo');
    await user.click(screen.getByRole('button', { name: /^add section$/i }));
    await user.click(screen.getByRole('button', { name: /save daily operations/i }));
    await waitFor(() => expect(updateOpsProcess).toHaveBeenCalledWith('r1', 'p1', expect.objectContaining({
      categories: expect.arrayContaining([
        expect.objectContaining({ key: 'new-section', label: 'New section', order: 3 }),
      ]),
    })));
  });

  it('deleting a section that still has a task is refused in the builder before any save happens', async () => {
    const user = userEvent.setup();
    render(<OpsBuilder restaurantId="r1" />);
    await screen.findByDisplayValue('Opening photo');
    // "Opening photo" (t1) is in the 'opening' section — 1 task, not the
    // process's total (which would also be 1 here, so this alone would not
    // catch a total-vs-per-section mix-up; CategoryEditor.test.jsx's own
    // fixture is the one that pins that distinction). This test's job is
    // narrower: prove the refusal actually reaches the screen when wired
    // into the real builder, and that it does NOT touch the network.
    await user.click(screen.getByRole('button', { name: /delete opening section/i }));
    expect(updateOpsProcess).not.toHaveBeenCalled();
    expect(await screen.findByText(/1 task in the "opening" section/i)).toBeInTheDocument();
  });

  it('surfaces the server-refused save in the UI rather than swallowing it', async () => {
    // Simulates exactly what the real server sends back for the key-drop
    // bite test (task-5-report.md) — categoryProblem's own wording — so this
    // pins that handleSave's existing catch block (built for task-8) keeps
    // doing its job for a category-shaped 400, not only a task-shaped one.
    updateOpsProcess.mockRejectedValueOnce({
      response: { data: { error: '1 task in the "opening" section — that section isn\'t in this list. Move the tasks first, or bring the section back.' } },
    });
    const user = userEvent.setup();
    render(<OpsBuilder restaurantId="r1" />);
    await screen.findByDisplayValue('Opening photo');
    await user.click(screen.getByRole('button', { name: /save daily operations/i }));
    expect(await screen.findByText(/1 task in the "opening" section/i)).toBeInTheDocument();
  });
});
