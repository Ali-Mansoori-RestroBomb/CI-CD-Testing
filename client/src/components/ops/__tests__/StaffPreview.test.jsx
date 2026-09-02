import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';

// task-8 brief: "the preview must reuse the real grouping rule, not
// re-implement it." The strongest proof of that isn't a StaffPreview fixture
// asserted against itself (that only proves the preview agrees with its own
// logic) — it's running the SAME underlying sections through the real "Today"
// screen (OpsPage.jsx) and through StaffPreview, and diffing what each one
// actually renders. That test (bottom of this file, "no drift") needs
// OpsPage's own mocks, so they're set up here too, hoisted the same way
// OpsPage.test.jsx itself does it.
vi.mock('../../../api/ops.js', () => ({
  getOpsToday: vi.fn(),
  tickOpsEntry: vi.fn(),
  uploadOpsPhoto: vi.fn(),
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
vi.mock('../../../api/staff.js', () => ({
  listStaffNames: vi.fn(),
}));
vi.mock('../../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ user: { restaurantId: 'rest1', role: 'owner' } }),
}));

import { getOpsToday, listOpsProcesses, listOpsTasks, listOpsTaskTemplates } from '../../../api/ops.js';
import { listStaffNames } from '../../../api/staff.js';
import OpsPage from '../../../pages/owner/OpsPage.jsx';
import StaffPreview from '../StaffPreview.jsx';

// Today's business date, computed the exact same way StaffPreview.jsx itself
// computes "today" (`new Date().toLocaleDateString('en-CA')`) — so a
// recurrence built from it excludes TODAY specifically, on whatever date this
// suite actually runs, rather than a date that will eventually rot.
const TODAY_YMD = new Date().toLocaleDateString('en-CA');

/** The weekday (0-6, Sun-Sat) of a 'YYYY-MM-DD' calendar date, evaluated
 *  locally — a calendar date's weekday is timezone-independent, so this
 *  agrees with appliesOn's own UTC-based weekday for the same string. */
function weekdayOf(ymd) {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(y, m - 1, d).getDay();
}

// A single fixed weekday that is NEVER today, derived from today's own
// weekday rather than hardcoded — this recurrence genuinely excludes today no
// matter which day this suite runs on.
const NOT_TODAY_RECURRENCE = { kind: 'weekly', daysOfWeek: [(weekdayOf(TODAY_YMD) + 1) % 7] };

function categories(labels) {
  return labels.map((label, i) => ({ key: `k${i}`, label, order: i }));
}

function task(over = {}) {
  return {
    _key: `local_${Math.random()}`,
    label: 'Untitled task',
    category: 'k0',
    proof: 'none',
    recurrence: { kind: 'daily' },
    assignee: { kind: 'role', role: 'manager' },
    ...over,
  };
}

function baseProcess(over = {}) {
  return {
    _id: 'p1',
    name: 'Daily ops',
    isActive: true,
    categories: categories(['Opening']),
    tasks: [],
    ...over,
  };
}

describe('StaffPreview', () => {
  it('renders sections in first-use order — deliberately NOT alphabetical and NOT category.order', () => {
    // category.order (0, 1, 2) spells Apple, Zebra, Middle — a plausible but
    // WRONG implementation might sort by that field, since OpsBuilder.jsx's
    // own sortedCategories() is right there and looks reusable. The real
    // rule (task-4, extracted task-8) is first-use-in-the-task-list, which
    // here is Zebra, Apple, Middle — neither alphabetical (Apple, Middle,
    // Zebra) nor category.order (Apple, Zebra, Middle). Any sort at all
    // would produce one of the other two orders, not this one.
    const process = baseProcess({
      categories: [
        { key: 'apple', label: 'Apple checks', order: 0 },
        { key: 'zebra', label: 'Zebra checks', order: 1 },
        { key: 'middle', label: 'Middle checks', order: 2 },
      ],
      tasks: [
        task({ _key: 'a', label: 'Check zebra crossing', category: 'zebra' }),
        task({ _key: 'b', label: 'Check apple crates', category: 'apple' }),
        task({ _key: 'c', label: 'Check middle shelf', category: 'middle' }),
      ],
    });
    render(<StaffPreview process={process} />);
    const headings = screen.getAllByRole('heading', { level: 3 });
    expect(headings.map((h) => h.textContent)).toEqual(['Zebra checks', 'Apple checks', 'Middle checks']);
  });

  it('shows a photo badge on a task that requires a photo', () => {
    const process = baseProcess({ tasks: [task({ _key: 'p', label: 'Opening shot', proof: 'photo' })] });
    render(<StaffPreview process={process} />);
    const row = screen.getByText('Opening shot').closest('li');
    expect(within(row).getByText(/photo/i)).toBeInTheDocument();
  });

  it('shows a system-fed task as automatic, with no tick control', () => {
    const process = baseProcess({
      tasks: [task({ _key: 's', label: 'Stock check', autoSource: 'stock_submitted' })],
    });
    render(<StaffPreview process={process} />);
    const row = screen.getByText('Stock check').closest('li');
    expect(within(row).getByText(/automatic/i)).toBeInTheDocument();
    // The real screen (OpsPage.jsx) refuses a hand-tick on an autoSource task
    // with a 400 — offering a control here that the real screen would refuse
    // is exactly the "reads as broken software" the task-7 brief warns about.
    expect(within(row).queryByRole('button', { name: /mark stock check done/i })).toBeNull();
  });

  it('gives an ordinary task a tick control', () => {
    const process = baseProcess({ tasks: [task({ _key: 'o', label: 'Wipe counters' })] });
    render(<StaffPreview process={process} />);
    const row = screen.getByText('Wipe counters').closest('li');
    expect(within(row).getByRole('button', { name: /mark wipe counters done/i })).toBeInTheDocument();
  });

  it('does not show a task whose recurrence excludes today — this is a Today preview, not the whole process', () => {
    const process = baseProcess({
      tasks: [
        task({ _key: 'w', label: 'Weekly deep clean', recurrence: NOT_TODAY_RECURRENCE }),
        task({ _key: 'd', label: 'Daily wipe down' }),
      ],
    });
    render(<StaffPreview process={process} />);
    expect(screen.getByText('Daily wipe down')).toBeInTheDocument();
    expect(screen.queryByText('Weekly deep clean')).toBeNull();
  });

  it('says nothing about other processes when none are active', () => {
    const process = baseProcess({ tasks: [task()] });
    render(<StaffPreview process={process} otherProcessActive={false} />);
    expect(screen.queryByText(/alongside your other processes/i)).toBeNull();
  });

  it('tells the owner staff will see this alongside another active process', () => {
    const process = baseProcess({ tasks: [task()] });
    render(<StaffPreview process={process} otherProcessActive />);
    expect(screen.getByText(/your staff will see these alongside your other processes/i)).toBeInTheDocument();
  });

  it('shows a placeholder rather than an empty frame when nothing is due today', () => {
    const process = baseProcess({ tasks: [] });
    render(<StaffPreview process={process} />);
    // No section list rendered at all — EmptyState's own title is itself an
    // <h3>, so "no heading" is not the right check here; "no task list" is.
    expect(screen.queryByRole('list')).toBeNull();
    // Distinct wording from OpsBuilder's own "No tasks yet. Add one below."
    // (that message is about the PROCESS having zero tasks at all; this one
    // is about TODAY specifically, which is also true the instant every task
    // in an otherwise-full process is scheduled for other days).
    expect(screen.getByText(/nothing.*today/i)).toBeInTheDocument();
  });

  it('also placeholders when the process has tasks, but none of them are due today', () => {
    const process = baseProcess({ tasks: [task({ recurrence: NOT_TODAY_RECURRENCE })] });
    render(<StaffPreview process={process} />);
    expect(screen.getByText(/nothing.*today/i)).toBeInTheDocument();
  });

  // FINAL REVIEW, finding 4: `process.tasks` here is OpsBuilder.jsx's own
  // local (possibly unsaved) shape, where a task the owner just clicked
  // Remove on stays in the array — carrying `_removed: true` — until Save
  // actually runs (the module docblock's soft-tombstone pattern). Without
  // filtering it out, the live preview would show a task the owner just
  // deleted as something staff will see today, which is exactly backwards
  // for a panel whose whole job is showing what staff will actually see.
  it('does not show a task the owner just removed but has not saved yet', () => {
    const process = baseProcess({
      tasks: [
        task({ _key: 'r', label: 'Removed task', _removed: true }),
        task({ _key: 'k', label: 'Kept task' }),
      ],
    });
    render(<StaffPreview process={process} />);
    expect(screen.queryByText('Removed task')).toBeNull();
    expect(screen.getByText('Kept task')).toBeInTheDocument();
  });
});

// task-8 brief's own test-hygiene warning: "A preview test that builds its
// own fixture and asserts the preview renders it proves nothing about
// drift." This block runs ONE canonical set of sections through the REAL
// "Today" screen (OpsPage.jsx, server-shaped `runs[].entries`) and through
// the REAL live preview (StaffPreview.jsx, owner-draft `process.tasks`), and
// diffs what each one actually put on screen — section order AND membership.
// If StaffPreview ever stopped importing utils/opsSections.js and grew its
// own grouping (a sort, grouping by key instead of label, anything), this is
// the test that would catch it, because the expected order here isn't
// hand-typed — it's read back from OpsPage's own real rendering of the exact
// same sections.
describe('StaffPreview and OpsPage agree on section order and membership (no drift)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    listOpsProcesses.mockResolvedValue({ processes: [] });
    listOpsTasks.mockResolvedValue({ tasks: [] });   // the Tasks tab loads on every mount
    listOpsTaskTemplates.mockResolvedValue({ templates: [] });  // the Build tab now lists repeating jobs
    listStaffNames.mockResolvedValue({ data: [] });
  });

  it('renders the same section headings, in the same order, containing the same tasks', async () => {
    // First-use order deliberately disagrees with alphabetical — the same
    // shape OpsPage.test.jsx's own task-4 fixture uses to pin this rule.
    const SPEC = [
      { key: 'zebra', label: 'Zebra checks', taskLabel: 'Check zebra crossing' },
      { key: 'apple', label: 'Apple checks', taskLabel: 'Check apple crates' },
      { key: 'middle', label: 'Middle checks', taskLabel: 'Check middle shelf' },
    ];

    // -- The real "Today" screen, from the server's entries shape.
    getOpsToday.mockResolvedValue({
      date: TODAY_YMD,
      runs: [{
        id: 'r1', processId: 'p1', processName: 'Daily ops',
        entries: SPEC.map((s, i) => ({
          taskId: `t${i}`, label: s.taskLabel, category: s.key, categoryLabel: s.label,
          proof: 'none', status: 'pending', auto: false, autoSource: null,
          doneByName: '', doneAt: null, note: '', photoUrl: '',
          assignee: { kind: 'role', role: 'manager' },
        })),
      }],
    });
    const { unmount } = render(<OpsPage />);
    const opsPageHeadings = (await screen.findAllByRole('heading', { level: 2 })).map((h) => h.textContent);
    expect(within(screen.getByTestId('ops-phase-zebra-checks')).getByText('Check zebra crossing')).toBeInTheDocument();
    unmount();

    // -- The same sections, as owner-drafted (unsaved) builder state.
    const process = {
      _id: 'p1', name: 'Daily ops', isActive: true,
      categories: SPEC.map((s, i) => ({ key: s.key, label: s.label, order: i })),
      tasks: SPEC.map((s, i) => task({ _key: `k${i}`, label: s.taskLabel, category: s.key })),
    };
    render(<StaffPreview process={process} />);
    const previewHeadings = screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
    expect(within(screen.getByTestId('ops-preview-section-zebra-checks')).getByText('Check zebra crossing')).toBeInTheDocument();

    expect(opsPageHeadings).toEqual(['Zebra checks', 'Apple checks', 'Middle checks']);
    expect(previewHeadings).toEqual(opsPageHeadings);
  });
});
