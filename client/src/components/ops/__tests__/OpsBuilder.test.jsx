import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('../../../api/ops.js', () => ({
  listOpsProcesses: vi.fn(),
  createOpsProcess: vi.fn(),
  updateOpsProcess: vi.fn(),
  deleteOpsProcess: vi.fn(),
  // ADDED (assigned tasks): OpsPage now loads and renders the Tasks tab from
  // this same module. vi.mock's factory REPLACES the module, so an export
  // missing here is `undefined` at the call site, not a passthrough.
  getOpsReport: vi.fn(),
  listOpsAwards: vi.fn(),
  createOpsAward: vi.fn(),
  listOpsTasks: vi.fn(),
  createOpsTask: vi.fn(),
  updateOpsTask: vi.fn(),
  submitOpsTask: vi.fn(),
  reviewOpsTask: vi.fn(),
  listOpsTaskTemplates: vi.fn(),
  saveOpsTaskTemplate: vi.fn(),
  deleteOpsTaskTemplate: vi.fn(),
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
import { OPS_TEMPLATES } from '../../../config/opsTemplates.js';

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
    // RENAMED (task-6): "Proof" -> "What staff must attach" is the whole
    // point of this task's relabelling — the accessible name changed with
    // it, so this query changed with it too, not just the fixture.
    expect(screen.getByLabelText(/what staff must attach for stock checked/i)).toBeDisabled();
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
    const sectionNameInputs = screen.getAllByLabelText(/section \d+ name/i);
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

  it('a section due-by time set in the builder is sent on save; a blank is sent as an empty string', async () => {
    const user = userEvent.setup();
    listOpsProcesses.mockResolvedValue({ processes: [{
      ...PROCESS,
      categories: DEFAULT_CATEGORIES.map((c) => (c.key === 'closing' ? { ...c, dueBy: '23:00' } : c)),
    }] });
    render(<OpsBuilder restaurantId="r1" />);
    await screen.findByDisplayValue('Opening photo');
    fireEvent.change(screen.getByLabelText('Section 1 due by'), { target: { value: '10:00' } });
    await user.click(screen.getByRole('button', { name: /save daily operations/i }));
    await waitFor(() => expect(updateOpsProcess).toHaveBeenCalledWith('r1', 'p1', expect.objectContaining({
      categories: [
        expect.objectContaining({ key: 'opening', dueBy: '10:00' }),
        expect.objectContaining({ key: 'during', dueBy: '' }),
        expect.objectContaining({ key: 'closing', dueBy: '23:00' }),
      ],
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
    // Review round 2, Minor 7: DEFAULT_CATEGORIES' 'opening' key and
    // 'Opening' label differ only by case, so a case-insensitive text query
    // against either one can't tell which is actually rendered — this
    // fixture's key and label ('am-prep' vs. 'Kitchen prep') share no
    // substring, so asserting the label appears AND the key doesn't is a
    // real assertion about which one the UI actually shows.
    const DISTINCT_LABEL_PROCESS = {
      _id: 'p10', name: 'Distinct label process', isActive: true,
      categories: [
        { key: 'am-prep', label: 'Kitchen prep', order: 0 },
        { key: 'during', label: 'During the day', order: 1 },
        { key: 'closing', label: 'Closing', order: 2 },
      ],
      tasks: [{
        _id: 't10', label: 'Prep task', category: 'am-prep', proof: 'none',
        recurrence: { kind: 'daily' }, assignee: { kind: 'role', role: 'manager' },
      }],
    };
    listOpsProcesses.mockResolvedValue({ processes: [DISTINCT_LABEL_PROCESS] });
    const user = userEvent.setup();
    render(<OpsBuilder restaurantId="r1" />);
    await screen.findByDisplayValue('Prep task');
    // "Prep task" (t10) is in the 'am-prep' section — 1 task, not the
    // process's total (which would also be 1 here, so this alone would not
    // catch a total-vs-per-section mix-up; CategoryEditor.test.jsx's own
    // fixture is the one that pins that distinction). This test's job is
    // narrower: prove the refusal actually reaches the screen when wired
    // into the real builder, that it does NOT touch the network, and that it
    // names the section by its current LABEL, not its internal key.
    await user.click(screen.getByRole('button', { name: /delete kitchen prep section/i }));
    expect(updateOpsProcess).not.toHaveBeenCalled();
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('1 task in the "Kitchen prep" section');
    expect(alert).not.toHaveTextContent('am-prep');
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

  // FINAL REVIEW, finding 4: the client-side blank-label pre-check
  // (handleSave, task-8 review round 2, Minor 9) had no test at any level —
  // without it, "Add task" leaves `label: ''` with nothing stopping Save from
  // reaching the network, and the owner would eventually see the server's raw
  // `e.message` instead of a friendly, row-naming error. Asserts BOTH halves:
  // the friendly message appears, AND the network is never reached — a save
  // that merely failed server-side afterwards would still show a message, but
  // would also have called updateOpsProcess first.
  it('refuses to save a task with a blank label before ever reaching the server', async () => {
    const user = userEvent.setup();
    render(<OpsBuilder restaurantId="r1" />);
    await screen.findByDisplayValue('Opening photo');
    await user.click(screen.getByRole('button', { name: /^add task$/i }));
    await user.click(screen.getByRole('button', { name: /save daily operations/i }));
    expect(await screen.findByText(/task 2 needs a label before this can be saved/i)).toBeInTheDocument();
    expect(updateOpsProcess).not.toHaveBeenCalled();
  });
});

// task-5 review round 2, Important 1: `isUnknownCategory` excluded
// `currentCategory === ''`, which is exactly what a pre-migration task looks
// like — `category` never set, the deprecated `phase` still on it (the model
// keeps `phase` alive on purpose for this window, OpsProcess.js). Before the
// fix: the Section `<select>` silently showed the FIRST category (a `<select>`
// with `value=""` matching no `<option>` — the same quirk the assignee
// picker's own guard documents at length), the owner had no visible sign
// anything was wrong, and the task's real section was discarded entirely on
// Save (`taskToPayload` never sent `phase`, and `category` was empty) — a
// closing task could silently become an opening one just by being re-saved
// untouched.
describe('OpsBuilder — legacy `phase` recovery (review round 2, Important 1)', () => {
  const LEGACY_PROCESS = {
    _id: 'p6', name: 'Legacy process', isActive: true,
    categories: DEFAULT_CATEGORIES,
    tasks: [{
      _id: 'tl', label: 'Legacy row', phase: 'closing', proof: 'none',
      recurrence: { kind: 'daily' }, assignee: { kind: 'role', role: 'manager' },
    }],
  };

  it("shows a pre-migration task's real section, recovered from the deprecated `phase` field — not the first option by accident", async () => {
    listOpsProcesses.mockResolvedValue({ processes: [LEGACY_PROCESS] });
    render(<OpsBuilder restaurantId="r1" />);
    await screen.findByDisplayValue('Legacy row');
    const section = screen.getByLabelText(/section for legacy row/i);
    expect(section.value).toBe('closing');
  });

  it("round-trips the recovered section on save, instead of discarding the task's only remaining trace of it", async () => {
    listOpsProcesses.mockResolvedValue({ processes: [LEGACY_PROCESS] });
    const user = userEvent.setup();
    render(<OpsBuilder restaurantId="r1" />);
    await screen.findByDisplayValue('Legacy row');
    await user.click(screen.getByRole('button', { name: /save legacy process/i }));
    await waitFor(() => expect(updateOpsProcess).toHaveBeenCalledWith('r1', 'p6', expect.objectContaining({
      tasks: [expect.objectContaining({ _id: 'tl', category: 'closing' })],
    })));
  });

  // Reachable without any legacy data too (the brief's own note): edit a
  // process down to zero sections, then Add task — `category` is `''` with
  // nothing to recover from `phase` either. The picker must not pretend that
  // is a real, known section — same guard, different trigger.
  it("flags a task's empty category as unrecognised when the process genuinely has sections and nothing to recover", async () => {
    const NO_RECOVERY_PROCESS = {
      _id: 'p8', name: 'No recovery process', isActive: true,
      categories: DEFAULT_CATEGORIES,
      tasks: [{
        _id: 'tn', label: 'No section row', proof: 'none',
        recurrence: { kind: 'daily' }, assignee: { kind: 'role', role: 'manager' },
      }],
    };
    listOpsProcesses.mockResolvedValue({ processes: [NO_RECOVERY_PROCESS] });
    render(<OpsBuilder restaurantId="r1" />);
    await screen.findByDisplayValue('No section row');
    const section = screen.getByLabelText(/section for no section row/i);
    // Not silently the first category — an explicit "nothing set" option,
    // distinguishable from a real choice.
    expect(section.value).toBe('');
    expect(screen.getByText(/no section set/i)).toBeInTheDocument();
  });
});

// Review round 2, Important 2: same gap as CategoryEditor's own sort, one
// level up — `sortedCategories(process)` feeds both the Section picker's
// option order and a new task's default category, and nothing fed it an
// array whose position disagreed with its own `order`, so removing its
// `.sort` left every existing test green.
describe('OpsBuilder — sortedCategories vs array position (review round 2, Important 2)', () => {
  const SHUFFLED_CATEGORIES_PROCESS = {
    _id: 'p9', name: 'Shuffled process', isActive: true,
    categories: [
      { key: 'b', label: 'Bravo', order: 2 },
      { key: 'c', label: 'Charlie', order: 0 },
      { key: 'a', label: 'Alpha', order: 1 },
    ],
    tasks: [],
  };

  it("sorts a process's sections by `order` for the Section picker, and picks the `order`-first one as a new task's default — not the array-first one", async () => {
    listOpsProcesses.mockResolvedValue({ processes: [SHUFFLED_CATEGORIES_PROCESS] });
    const user = userEvent.setup();
    render(<OpsBuilder restaurantId="r1" />);
    await screen.findByText('Shuffled process');
    await user.click(screen.getByRole('button', { name: /^add task$/i }));
    const section = screen.getByLabelText(/section for task 1/i);
    const values = Array.from(section.querySelectorAll('option')).map((o) => o.value);
    expect(values).toEqual(['c', 'a', 'b']);
    // 'c' (Charlie, order 0) is the default — not 'b' (Bravo, array position 0).
    expect(section.value).toBe('c');
  });
});

// task-6: plain language, inline hints, progressive disclosure. The owner
// opening this screen is a restaurant operator, not a developer — "Proof"
// and "System signal" used to be bare, unexplained dropdowns; this task
// relabels them, adds a hint under every field, and hides everything but
// Task + Section behind "More options" unless the row already needs to show
// more (task-6-brief.md's two load-bearing rules).
describe('OpsBuilder — plain language, hints, progressive disclosure (task-6)', () => {
  // A task carrying every default `newTask` seeds — the shape "a plain daily
  // task" means in practice. Same six required fields every other fixture in
  // this file uses, just none of them non-default.
  const DEFAULT_TASK = {
    _id: 'pd1', label: 'Wipe counters', category: 'opening', proof: 'none',
    recurrence: { kind: 'daily' }, assignee: { kind: 'role', role: 'manager' },
  };
  const DEFAULT_TASK_PROCESS = {
    _id: 'pdflt', name: 'Default task process', isActive: true,
    categories: DEFAULT_CATEGORIES, tasks: [DEFAULT_TASK],
  };

  it('a plain daily task starts collapsed', async () => {
    // label + section only; proof/signal/recurrence/assignee behind More options.
    listOpsProcesses.mockResolvedValue({ processes: [DEFAULT_TASK_PROCESS] });
    render(<OpsBuilder restaurantId="r1" />);
    await screen.findByDisplayValue('Wipe counters');
    expect(screen.queryByLabelText(/what staff must attach/i)).toBeNull();
    expect(screen.queryByLabelText(/tick itself when/i)).toBeNull();
    expect(screen.queryByLabelText(/assign wipe counters to/i)).toBeNull();
    expect(screen.queryByRole('group', { name: /repeats/i })).toBeNull();
    // Task + Section are the two fields the brief says stay visible regardless.
    expect(screen.getByDisplayValue('Wipe counters')).toBeInTheDocument();
    expect(screen.getByLabelText(/section for wipe counters/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^more options$/i })).toHaveAttribute('aria-expanded', 'false');
  });

  // ONE TEST PER TRIGGER (task-6 brief's own test-hygiene note): a single
  // test that set all four non-defaults at once and asserted "something is
  // expanded" would still pass if three of the four `hasNonDefaultConfig`
  // branches were dead code — only the fourth would be doing any work. Each
  // of these four fixtures changes exactly ONE field off the default.
  it('a task that already needs a photo starts expanded', async () => {
    // Otherwise the requirement is invisible behind a collapsed control,
    // which is worse than the crowding the collapse fixes.
    const task = { ...DEFAULT_TASK, _id: 'pt1', label: 'Proof task', proof: 'photo' };
    listOpsProcesses.mockResolvedValue({ processes: [{ ...DEFAULT_TASK_PROCESS, tasks: [task] }] });
    render(<OpsBuilder restaurantId="r1" />);
    await screen.findByDisplayValue('Proof task');
    expect(await screen.findByLabelText(/what staff must attach/i)).toBeInTheDocument();
  });

  it('a task fed by a system signal starts expanded', async () => {
    const task = { ...DEFAULT_TASK, _id: 'pt2', label: 'Signal task', autoSource: 'stock_submitted' };
    listOpsProcesses.mockResolvedValue({ processes: [{ ...DEFAULT_TASK_PROCESS, tasks: [task] }] });
    render(<OpsBuilder restaurantId="r1" />);
    await screen.findByDisplayValue('Signal task');
    expect(await screen.findByLabelText(/tick itself when/i)).toBeInTheDocument();
  });

  it('a task with a non-daily recurrence starts expanded', async () => {
    const task = { ...DEFAULT_TASK, _id: 'pt3', label: 'Weekly task', recurrence: { kind: 'weekly', daysOfWeek: [1] } };
    listOpsProcesses.mockResolvedValue({ processes: [{ ...DEFAULT_TASK_PROCESS, tasks: [task] }] });
    render(<OpsBuilder restaurantId="r1" />);
    await screen.findByDisplayValue('Weekly task');
    expect(await screen.findByRole('group', { name: /repeats/i })).toBeInTheDocument();
  });

  // CHANGED (final review, finding 3): an explicit (non-manager) assignee
  // used to be a fifth trigger here, on top of proof/autoSource/recurrence.
  // It defeated progressive disclosure for the one path it matters most —
  // applying a template (task-7) — since nearly every template task names a
  // real role (a cashier counts the till), so choosing one landed the owner
  // on a wall of open rows instead of a scannable collapsed list. Unlike a
  // photo requirement or a system signal, who is assigned does not change
  // what staff must physically do, so hiding it behind "More options" isn't
  // the same kind of invisible-requirement risk. This test now pins the
  // OPPOSITE of what it originally asserted: an assignee alone, with
  // everything else at its default, must NOT force a row open.
  it('a task with only a non-manager assignee (nothing else non-default) still starts collapsed', async () => {
    const task = { ...DEFAULT_TASK, _id: 'pt4', label: 'Assigned task', assignee: { kind: 'role', role: 'kitchen' } };
    listOpsProcesses.mockResolvedValue({ processes: [{ ...DEFAULT_TASK_PROCESS, tasks: [task] }] });
    render(<OpsBuilder restaurantId="r1" />);
    await screen.findByDisplayValue('Assigned task');
    expect(screen.queryByLabelText(/assign assigned task to/i)).toBeNull();
    expect(screen.getByRole('button', { name: /^more options$/i })).toHaveAttribute('aria-expanded', 'false');
  });

  it('"More options" is a real toggle button that flips aria-expanded and reveals the rest', async () => {
    const user = userEvent.setup();
    listOpsProcesses.mockResolvedValue({ processes: [DEFAULT_TASK_PROCESS] });
    render(<OpsBuilder restaurantId="r1" />);
    await screen.findByDisplayValue('Wipe counters');
    const toggle = screen.getByRole('button', { name: /^more options$/i });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('button', { name: /^fewer options$/i })).toBeInTheDocument();
    expect(screen.getByLabelText(/what staff must attach for wipe counters/i)).toBeInTheDocument();
  });

  // Brief's own Step-1 example, verbatim shape — kept, but see the report for
  // why this alone is a weak test: the strings it checks for are constants
  // this same change just typed in, so it mostly proves the copy was pasted,
  // not that it reaches the right control. The next test is the real one.
  it('explains each field without being asked', async () => {
    // Uses the shared beforeEach fixture (PROCESS.tasks[0]: proof 'photo',
    // assignee 'supervisor') — non-default proof alone is enough (assignee no
    // longer triggers expansion, see finding 3 above), so the row is expanded
    // on mount with no click needed.
    render(<OpsBuilder restaurantId="r1" />);
    await screen.findByDisplayValue('Opening photo');
    expect(screen.getByText(/what staff will see on their phone/i)).toBeInTheDocument();
    expect(screen.getByText(/where this sits in the day/i)).toBeInTheDocument();
    expect(screen.getByText(/anyone with this role can tick it/i)).toBeInTheDocument();
    expect(screen.getByText(/nothing, a short note, or a photo/i)).toBeInTheDocument();
    expect(screen.getByText(/RestroBomb already sees this happen/i)).toBeInTheDocument();
    expect(screen.getByText(/which days this appears/i)).toBeInTheDocument();
  });

  // The test that actually matters (task-6 brief's test-hygiene note): a
  // hint sitting next to its control by coincidence of DOM order is not the
  // same as a hint a screen reader will announce FOR that control. Asserting
  // `toHaveAccessibleDescription` fails if the hint's `id` and the control's
  // `aria-describedby` ever drift apart — e.g. two `useId()` calls swapped,
  // or a hint moved to a sibling row — in a way `getByText` never would.
  it('associates each hint with its control via an accessible description, not just nearby text', async () => {
    render(<OpsBuilder restaurantId="r1" />);
    await screen.findByDisplayValue('Opening photo');

    const taskInput = screen.getByLabelText(/^task$/i);
    expect(taskInput).toHaveAccessibleDescription('What staff will see on their phone');

    const section = screen.getByLabelText(/section for opening photo/i);
    expect(section).toHaveAccessibleDescription('Where this sits in the day');

    const assignee = screen.getByLabelText(/assign opening photo to/i);
    expect(assignee).toHaveAccessibleDescription('Anyone with this role can tick it — the record shows who did');

    const proof = screen.getByLabelText(/what staff must attach for opening photo/i);
    expect(proof).toHaveAccessibleDescription('Nothing, a short note, or a photo');

    const autoSource = screen.getByLabelText(/tick itself when… for opening photo/i);
    expect(autoSource).toHaveAccessibleDescription('RestroBomb already sees this happen, so nobody re-declares it');

    // RecurrenceEditor owns its own internal "Repeats" label/select and this
    // task's brief scopes the edit to OpsBuilder.jsx only, so the hint is
    // wired to a wrapping `role="group"` rather than the inner <select> —
    // still a real accessible-description association, just at the
    // composite-widget boundary instead of on the leaf control.
    const recurrenceGroup = screen.getByRole('group', { name: /repeats/i });
    expect(recurrenceGroup).toHaveAccessibleDescription('Which days this appears. Every day unless you narrow it');
  });
});

// task-7: templates instead of a blank first task row. TemplatePicker.test.jsx
// covers the component in isolation (which template's `onChoose` fires on
// which click); the assertions that actually matter for THIS feature — does
// choosing a card change the builder's state, and does it avoid touching the
// network — can only be exercised wired into the real OpsBuilder, since
// TemplatePicker itself owns neither. Test-hygiene trap named in the brief:
// "a picker test asserting the cards render proves nothing about what
// choosing one does" — every test below asserts the STATE after a choice,
// not just that a control exists.
describe('OpsBuilder — templates for a first checklist (task-7)', () => {
  const EMPTY_PROCESS = {
    _id: 'pt1', name: 'Empty process', isActive: true,
    categories: DEFAULT_CATEGORIES,
    tasks: [],
  };

  it('offers a template picker instead of a blank list when a process has no tasks', async () => {
    listOpsProcesses.mockResolvedValue({ processes: [EMPTY_PROCESS] });
    render(<OpsBuilder restaurantId="r1" />);
    await screen.findByText('Empty process');
    for (const tpl of OPS_TEMPLATES) {
      expect(screen.getByRole('button', { name: new RegExp(`use the ${tpl.name} template`, 'i') })).toBeInTheDocument();
    }
    expect(screen.getByRole('button', { name: /^start empty$/i })).toBeInTheDocument();
    expect(screen.queryByText(/no tasks yet\. add one below\./i)).toBeNull();
  });

  it('offers the same picker the moment "New process" creates one, since it also starts at zero tasks', async () => {
    // task-7 brief: "shown when a process has no tasks, and from New
    // process" — these are the same condition, not two code paths: a
    // freshly created process always starts with zero tasks, so the picker
    // that already handles the first case handles this one for free.
    const user = userEvent.setup();
    createOpsProcess.mockResolvedValueOnce({ process: EMPTY_PROCESS });
    render(<OpsBuilder restaurantId="r1" />);
    await user.click(await screen.findByRole('button', { name: /new process/i }));
    await user.type(screen.getByLabelText(/process name/i), 'Empty process');
    await user.click(screen.getByRole('button', { name: /^create$/i }));
    expect(await screen.findByRole('button', { name: /use the full day template/i })).toBeInTheDocument();
  });

  it('choosing a template fills the builder state — task rows and sections actually change — without calling the network', async () => {
    listOpsProcesses.mockResolvedValue({ processes: [EMPTY_PROCESS] });
    const user = userEvent.setup();
    render(<OpsBuilder restaurantId="r1" />);
    await screen.findByText('Empty process');
    await user.click(screen.getByRole('button', { name: /use the closing routine template/i }));

    // The builder's task rows genuinely changed: every closing-routine task
    // label is now a real, editable row (`getByDisplayValue`, not text
    // rendered somewhere on the page as part of the picker card itself —
    // the picker is gone the instant tasks.length > 0).
    const closingRoutine = OPS_TEMPLATES.find((t) => t.id === 'closing-routine');
    for (const t of closingRoutine.tasks) {
      expect(screen.getByDisplayValue(t.label)).toBeInTheDocument();
    }
    // Sections replaced with the TEMPLATE's own single "Closing" section —
    // not left at the process's original three DEFAULT_CATEGORIES. Picking
    // `closing-routine` (1 section) rather than `full-day` (also 3, same as
    // DEFAULT_CATEGORIES) is deliberate: a count of 3 before and after would
    // pass whether or not anything was actually replaced.
    expect(screen.getAllByLabelText(/section \d+ name/i)).toHaveLength(1);

    // "Choosing a template must not save anything" (task-7 brief) — no
    // network call happened as a result of the click.
    expect(createOpsProcess).not.toHaveBeenCalled();
    expect(updateOpsProcess).not.toHaveBeenCalled();
  });

  // FINAL REVIEW, finding 3: `hasNonDefaultConfig` used to treat any
  // non-manager assignee as "non-default", which expanded almost every row a
  // template produces — cafe-daily 10/10, full-day 11/14, closing-routine
  // 5/6 (see final-fixes-report.md) — landing the flagship "start from a
  // template" path on exactly the wall of open dropdowns progressive
  // disclosure exists to prevent. No test at task 6 or task 7 asserted
  // collapse state after applying a template; this is that assertion.
  it('applying a template leaves ordinary tasks collapsed — only a real proof requirement or an unusual recurrence stays expanded', async () => {
    listOpsProcesses.mockResolvedValue({ processes: [EMPTY_PROCESS] });
    const user = userEvent.setup();
    render(<OpsBuilder restaurantId="r1" />);
    await screen.findByText('Empty process');
    await user.click(screen.getByRole('button', { name: /use the closing routine template/i }));
    await screen.findByDisplayValue('Cash count');

    // Plain daily tasks with nothing but a role assignee — including three
    // assigned to a role OTHER than manager (kitchen, kitchen, supervisor) —
    // stay collapsed now that assignee alone is no longer "advanced config".
    for (const label of ['Equipment switched off', 'Bins taken out', 'Floors mopped', 'Doors locked']) {
      const row = screen.getByDisplayValue(label).closest('.rounded-lg.border.border-gray-200');
      expect(within(row).getByRole('button', { name: /^more options$/i })).toHaveAttribute('aria-expanded', 'false');
    }

    // A note-proof task and a weekly, photo-proof task genuinely need
    // attention the collapsed view would hide, so they stay expanded.
    const cashCountRow = screen.getByDisplayValue('Cash count').closest('.rounded-lg.border.border-gray-200');
    expect(within(cashCountRow).getByRole('button', { name: /^fewer options$/i })).toBeInTheDocument();
    const deepCleanRow = screen.getByDisplayValue('Weekly deep clean (grease trap)').closest('.rounded-lg.border.border-gray-200');
    expect(within(deepCleanRow).getByRole('button', { name: /^fewer options$/i })).toBeInTheDocument();
  });

  it('only reaches the server once Save is clicked, and sends the template exactly as chosen', async () => {
    listOpsProcesses.mockResolvedValue({ processes: [EMPTY_PROCESS] });
    const user = userEvent.setup();
    render(<OpsBuilder restaurantId="r1" />);
    await screen.findByText('Empty process');
    await user.click(screen.getByRole('button', { name: /use the full day template/i }));
    await user.click(screen.getByRole('button', { name: /save empty process/i }));
    await waitFor(() => expect(updateOpsProcess).toHaveBeenCalledWith('r1', 'pt1', expect.objectContaining({
      tasks: expect.arrayContaining([
        expect.objectContaining({ label: 'Stock check', autoSource: 'stock_submitted', proof: 'none' }),
        expect.objectContaining({ label: 'Day tally', autoSource: 'day_closed', proof: 'none' }),
      ]),
    })));
    // A freshly-chosen template task has never touched the server — same
    // landmine `taskToPayload` already guards for a hand-typed new task
    // (task-8's own bite test): it must not carry an `_id` conjured from
    // nowhere.
    const call = updateOpsProcess.mock.calls.find((c) => c[1] === 'pt1');
    const sentStockCheck = call[2].tasks.find((t) => t.label === 'Stock check');
    expect(sentStockCheck._id).toBeUndefined();
  });

  it('Start empty dismisses the picker and leaves the plain empty state — Add task still works', async () => {
    listOpsProcesses.mockResolvedValue({ processes: [EMPTY_PROCESS] });
    const user = userEvent.setup();
    render(<OpsBuilder restaurantId="r1" />);
    await screen.findByText('Empty process');
    await user.click(screen.getByRole('button', { name: /^start empty$/i }));
    // The real test of dismissal: tasks.length is STILL 0 here (nothing was
    // added), so only the dismissed flag — not the task count — is what
    // keeps the picker off screen.
    expect(screen.queryByRole('button', { name: /use the full day template/i })).toBeNull();
    expect(screen.getByText(/no tasks yet\. add one below\./i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^add task$/i }));
    expect(screen.getByLabelText(/^task$/i)).toBeInTheDocument();
    expect(createOpsProcess).not.toHaveBeenCalled();
    expect(updateOpsProcess).not.toHaveBeenCalled();
  });

  // Distinct from the test above: removing the just-added task brings
  // `visibleTasks.length` back to 0, which is the OTHER half of the picker's
  // show condition. Without a persisted "dismissed" flag, that alone would
  // bring the picker straight back — an owner who typed a task and deleted
  // it before saving would suddenly see template cards again mid-edit. This
  // is what the last assertion in the test above could NOT catch (task count
  // there never returned to 0).
  it('does not resurrect the picker after Start empty, even if a manually added task is removed again', async () => {
    listOpsProcesses.mockResolvedValue({ processes: [EMPTY_PROCESS] });
    const user = userEvent.setup();
    render(<OpsBuilder restaurantId="r1" />);
    await screen.findByText('Empty process');
    await user.click(screen.getByRole('button', { name: /^start empty$/i }));
    await user.click(screen.getByRole('button', { name: /^add task$/i }));
    await user.click(screen.getByRole('button', { name: /remove task 1/i }));
    expect(screen.getByText(/no tasks yet\. add one below\./i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /use the full day template/i })).toBeNull();
  });
});
