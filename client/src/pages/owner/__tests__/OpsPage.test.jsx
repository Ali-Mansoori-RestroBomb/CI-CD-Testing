import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('../../../api/ops.js', () => ({
  getOpsToday: vi.fn(),
  tickOpsEntry: vi.fn(),
  undoOpsEntry: vi.fn(),
  uploadOpsPhoto: vi.fn(),
  // ADDED (task-8 review round 2, Important 5): OpsPage.jsx now statically
  // renders <OpsBuilder> on the Build tab, and OpsBuilder imports these four
  // from this same module — unmocked, clicking Build would call `undefined`
  // as a function the moment the tab actually mounted it.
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
// ADDED (task-8 review round 3, point B). OpsBuilder also imports
// `listStaffNames` from `api/staff.js`. Left unmocked here, the "Build tab"
// test's owner case mounted OpsBuilder against the REAL, unmocked
// `listStaffNames`.
//
// CORRECTED (task-8 review round 4): the reasoning above this line, as
// originally written, claimed that call reaches the network — it does not,
// and saying so was never actually verified. Confirmed directly (a
// disposable probe calling the real `listStaffNames` against this file's own
// `authStore` mock): it rejects with `TypeError: useAuthStore.getState is
// not a function`, before any transport, not a live XHR. The real cause is
// this file's `authStore` mock exporting `useAuthStore` as a bare selector
// function with no `getState` — real Zustand hooks carry `getState` as a
// static property, `axiosInstance.js`'s request interceptor calls
// `useAuthStore.getState().user` (line 66) to check for a KDS device
// session, and a mock missing that property throws before the request ever
// leaves the interceptor. `OpsBuilder`'s own `.catch(() => setStaff([]))`
// swallows the TypeError exactly as it would swallow a real network
// failure, which is what made the wrong diagnosis look plausible. The fix
// stays regardless: a deterministic `{ data: [] }` from a real mock beats a
// TypeError silently caught by a `.catch` that was never meant to be this
// call's actual safety net.
vi.mock('../../../api/staff.js', () => ({
  listStaffNames: vi.fn(),
}));

// DEVIATION from the brief's Step 2 listing (documented in task-7-report.md):
// every sibling owner-page test that reads `restaurantId` off the auth store
// mocks it this same way (see ReportsPnlPage.test.jsx) — real localStorage is
// empty in this environment, so without this mock `user` is null and
// `restaurantId` is `undefined`. That broke "ticks a plain task": its
// `expect.anything()` on the first arg to `tickOpsEntry` cannot match
// `undefined` (Jest/Vitest's own definition of that matcher — see
// @vitest/expect's `Anything.asymmetricMatch`, `other != null`), reproduced
// verbatim (`Received: [undefined, "r1", "t1", {}]`) before this mock was added.
//
// EXTENDED (task-8 review round 2, Important 5): `role` is now mutable via
// `vi.hoisted` rather than baked into the factory — every existing test in
// this file still gets `role: 'owner'` (the default below is unchanged), but
// the new "Build tab" describe block can swap it per test to actually
// exercise the non-owner branch, which no test here ever had before. `let`
// declared inside `vi.hoisted` so it is safe to reference from within the
// (separately hoisted) `vi.mock` factory below.
const { getMockUser, setMockUser } = vi.hoisted(() => {
  let user = { restaurantId: 'rest1', role: 'owner' };
  return { getMockUser: () => user, setMockUser: (u) => { user = u; } };
});
vi.mock('../../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ user: getMockUser() }),
}));

import { getOpsToday, tickOpsEntry, undoOpsEntry, uploadOpsPhoto, listOpsProcesses, listOpsTasks, getOpsReport, listOpsAwards, listOpsTaskTemplates } from '../../../api/ops.js';
import { listStaffNames } from '../../../api/staff.js';
import OpsPage from '../OpsPage.jsx';

const entry = (over = {}) => ({
  // `category`/`categoryLabel` (task-4), not `phase`: Task 3 stopped sending
  // `phase` on `GET /ops/today` entirely, resolving `categoryLabel`
  // server-side through a three-layer fallback so it is always populated —
  // this fixture mirrors that real shape rather than the retired enum.
  taskId: 't1', label: 'Opening photo', category: 'opening', categoryLabel: 'Opening', proof: 'none',
  // `autoSource` (task-7 review, Important 2) is the field real server
  // responses actually carry — `null` for an ordinary task, one of
  // OpsProcess.AUTO_SOURCES (e.g. 'stock_submitted') for a system-fed one,
  // snapshotted at materialisation regardless of whether it has fired yet
  // (server/src/services/opsRun.service.js's buildEntries). `auto` stays
  // alongside it — it only ever turns true once the system HAS fired — for
  // fixtures that need to represent that already-completed state too.
  status: 'pending', auto: false, autoSource: null, doneByName: '', doneAt: null, note: '', photoUrl: '',
  assignee: { kind: 'role', role: 'supervisor' }, ...over,
});

const payload = (entries) => ({
  date: '2026-08-12',
  runs: [{ id: 'r1', processId: 'p1', processName: 'Daily operations', entries }],
});

beforeEach(() => {
  vi.clearAllMocks();
  tickOpsEntry.mockResolvedValue({ ok: true });
  listOpsProcesses.mockResolvedValue({ processes: [] });
  listOpsTasks.mockResolvedValue({ tasks: [] });   // the Tasks tab loads on every mount
  listOpsAwards.mockResolvedValue({ awards: [] });  // rides alongside the report
  listOpsTaskTemplates.mockResolvedValue({ templates: [] });  // the Build tab now lists repeating jobs
  // Same axios-response shape client/src/api/staff.js's real listStaffNames
  // returns (`{ data: [...] }`, not the array directly) — matching
  // OpsBuilder.test.jsx's own mock rather than inventing a second shape.
  listStaffNames.mockResolvedValue({ data: [] });
  // Reset to the default every test in this file (before this round) relied
  // on implicitly — a test that calls `setMockUser` must not leak its role
  // into whichever test runs next.
  setMockUser({ restaurantId: 'rest1', role: 'owner' });
});

describe('Ops today', () => {
  // REWRITTEN for task-4 (originally task-7 review, Important 4 — see that
  // history in task-7-report.md). There is no fixed category order any more:
  // Task 1 made categories an owner-defined, ordered list per process, so
  // sections are laid out by first use, not a hardcoded enum (task-4 brief).
  // The fixture below is deliberately NOT alphabetical (Closing, Opening,
  // During the day) so the heading order can only come from insertion order,
  // never an incidental sort. Headings are still targeted by ROLE (`<h2>`),
  // not text — a task label is a `<p>`, so it can never satisfy
  // `getByRole('heading', ...)`, which is what makes this immune to the
  // exact loose-matcher trap task-7's own history warns about.
  it('groups tasks by category, in first-use order, with a real done/total count each', async () => {
    getOpsToday.mockResolvedValue(payload([
      entry({ taskId: 't1', label: 'Closing clean', category: 'closing', categoryLabel: 'Closing', status: 'done', doneByName: 'Ramesh' }),
      entry({ taskId: 't2', label: 'Opening photo', category: 'opening', categoryLabel: 'Opening' }),
      entry({ taskId: 't3', label: 'Midday stock check', category: 'during', categoryLabel: 'During the day' }),
    ]));
    render(<OpsPage />);

    const headings = await screen.findAllByRole('heading', { level: 2 });
    expect(headings.map((h) => h.textContent)).toEqual(['Closing', 'Opening', 'During the day']);

    // Each task renders under ITS OWN section, not just somewhere on the page.
    expect(within(screen.getByTestId('ops-phase-closing')).getByText('Closing clean')).toBeInTheDocument();
    expect(within(screen.getByTestId('ops-phase-opening')).getByText('Opening photo')).toBeInTheDocument();
    expect(within(screen.getByTestId('ops-phase-during-the-day')).getByText('Midday stock check')).toBeInTheDocument();

    // Real per-section counts: Closing has its one task done; the other two
    // sections have their one task still pending.
    expect(within(screen.getByTestId('ops-phase-closing')).getByText('1/1')).toBeInTheDocument();
    expect(within(screen.getByTestId('ops-phase-opening')).getByText('0/1')).toBeInTheDocument();
    expect(within(screen.getByTestId('ops-phase-during-the-day')).getByText('0/1')).toBeInTheDocument();
  });

  it('ticks a plain task', async () => {
    getOpsToday.mockResolvedValue(payload([entry()]));
    const user = userEvent.setup();
    render(<OpsPage />);
    await user.click(await screen.findByRole('button', { name: /mark opening photo done/i }));
    await waitFor(() => expect(tickOpsEntry).toHaveBeenCalledWith(
      expect.anything(), 'r1', 't1', expect.any(Object)));
  });

  it('shows a system-completed task as done by the system, with no button', async () => {
    getOpsToday.mockResolvedValue(payload([
      // `autoSource` added alongside the brief's original `auto: true` fixture
      // (task-7 review, Important 2) — real server data always carries both
      // together once a task has actually been auto-satisfied (see
      // opsAutoSatisfy.service.js), and it is `autoSource`, not `auto`, that
      // the page's "Completed automatically" copy now keys off.
      entry({ status: 'done', auto: true, autoSource: 'stock_submitted', doneByName: 'System', label: 'Stock checked' }),
    ]));
    render(<OpsPage />);
    expect(await screen.findByText(/system/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /mark stock checked done/i })).toBeNull();
  });

  // ADDITION beyond the brief's Step 2 listing (documented in task-7-report.md,
  // Step 7). The test above pairs `auto: true` with `status: 'done'`, so its
  // "no button" assertion was satisfied by the `isDone` branch alone — the
  // Step 7 bite test (drop the `auto`-only branch, keep the `isDone` one)
  // proved this stayed green.
  //
  // RETARGETED (task-7 review, Minor 9): this case originally used `{ auto:
  // true, status: 'pending' }` to isolate the rule — but the server can NEVER
  // produce that combination (`auto` only turns true once
  // opsAutoSatisfy.service.js has actually fired, at which point it also sets
  // `status: 'done'` in the same update). The real gap this needs to cover is
  // `getToday`'s own entry projection dropping `autoSource` for a task that
  // HASN'T fired yet (task-7 review, Important 2) — i.e. `{ status: 'pending',
  // autoSource: 'stock_submitted', auto: false }`, exactly what
  // opsRun.controller.test.js's "today's entry for a not-yet-fired auto task
  // still says which signal will complete it" now proves getToday sends.
  it('gives a still-pending auto task no button either', async () => {
    getOpsToday.mockResolvedValue(payload([
      entry({ status: 'pending', autoSource: 'stock_submitted', label: 'Stock checked' }),
    ]));
    render(<OpsPage />);
    expect(await screen.findByText('Stock checked')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /mark stock checked done/i })).toBeNull();
  });

  it('names who completed a task and when', async () => {
    getOpsToday.mockResolvedValue(payload([
      entry({ status: 'done', doneByName: 'Ramesh', doneAt: '2026-08-12T04:30:00.000Z' }),
    ]));
    render(<OpsPage />);
    expect(await screen.findByText(/Ramesh/)).toBeInTheDocument();
  });

  // ADDITION (task-7 review, Minor 8): the brief's test above only checks
  // `/Ramesh/` — its own name promises "and when", but nothing in the
  // assertions would notice if `formatDoneAt` returned `''` unconditionally.
  // The expected time string is computed here with the SAME call OpsPage.jsx
  // makes (`toLocaleTimeString('en-IN', { hour: '2-digit', minute:
  // '2-digit', hour12: true })`) rather than hard-coded, so this does not
  // depend on which timezone happens to run the suite — it still catches the
  // actual reported gap (an empty/missing time) and any case where the "at
  // <time>" fragment simply never renders.
  it('names who completed a task and when — the time itself actually renders', async () => {
    const doneAt = '2026-08-12T04:30:00.000Z';
    getOpsToday.mockResolvedValue(payload([
      entry({ status: 'done', doneByName: 'Ramesh', doneAt }),
    ]));
    render(<OpsPage />);
    await screen.findByText(/Ramesh/);
    const expectedTime = new Date(doneAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true });
    expect(screen.getByText((content) => content.includes(expectedTime))).toBeInTheDocument();
  });

  it('tells you when there is nothing to do rather than showing a blank page', async () => {
    getOpsToday.mockResolvedValue({ date: '2026-08-12', runs: [] });
    render(<OpsPage />);
    expect(await screen.findByText(/no operations/i)).toBeInTheDocument();
  });

  it('surfaces a refusal from the server instead of failing silently', async () => {
    getOpsToday.mockResolvedValue(payload([entry({ proof: 'photo' })]));
    tickOpsEntry.mockRejectedValue({ response: { data: { error: 'This task needs a photo.' } } });
    const user = userEvent.setup();
    render(<OpsPage />);
    await user.click(await screen.findByRole('button', { name: /mark opening photo done/i }));
    expect(await screen.findByText(/needs a photo/i)).toBeInTheDocument();
  });

  // ADDITION (task-7 review, Important 5): a done photo-proof task uploaded
  // and ticked, but nothing ever showed the photo again — write-only proof
  // defeats the point of a proof a manager can check up on later.
  it('shows the photo for a completed photo-proof task', async () => {
    getOpsToday.mockResolvedValue(payload([
      entry({ proof: 'photo', status: 'done', doneByName: 'Priya', photoUrl: 'https://cdn.example/opening.jpg' }),
    ]));
    render(<OpsPage />);
    const link = await screen.findByRole('link', { name: /view photo/i });
    expect(link).toHaveAttribute('href', 'https://cdn.example/opening.jpg');
    expect(screen.getByRole('img', { name: /proof photo/i })).toHaveAttribute('src', 'https://cdn.example/opening.jpg');
  });

  // ADDITION (task-7 review, Minor 12): with more than one process running
  // today, a merged section view gives no hint which checklist a task came
  // from unless the process name is shown.
  it('tags each task with its process name when more than one process runs today', async () => {
    getOpsToday.mockResolvedValue({
      date: '2026-08-12',
      runs: [
        { id: 'r1', processId: 'p1', processName: 'Daily operations', entries: [entry({ taskId: 't1', label: 'Opening photo' })] },
        { id: 'r2', processId: 'p2', processName: 'Weekly deep clean', entries: [entry({ taskId: 't2', label: 'Scrub the fryer', category: 'closing', categoryLabel: 'Closing' })] },
      ],
    });
    render(<OpsPage />);
    await screen.findByText('Opening photo');
    expect(screen.getByText('Daily operations')).toBeInTheDocument();
    expect(screen.getByText('Weekly deep clean')).toBeInTheDocument();
  });

  it('tags nothing when only one process runs today', async () => {
    getOpsToday.mockResolvedValue(payload([entry()]));
    render(<OpsPage />);
    await screen.findByText('Opening photo');
    expect(screen.queryByText('Daily operations')).toBeNull();
  });

  // task-4: Task 3 replaced the hardcoded opening/during/closing enum with
  // owner-defined `categories[]` per process. These four tests are the
  // brief's Step 1, first one used verbatim.
  describe('grouping by category label across processes (task-4)', () => {
    it('merges two processes that use the same section name', async () => {
      getOpsToday.mockResolvedValue({ date: '2026-08-14', runs: [
        { id: 'r1', processId: 'p1', processName: 'Daily', entries: [entry({ taskId: 't1', label: 'Machine flush', category: 'opening', categoryLabel: 'Opening' })] },
        { id: 'r2', processId: 'p2', processName: 'Weekly', entries: [entry({ taskId: 't2', label: 'Degrease hood', category: 'opening-2', categoryLabel: 'Opening' })] },
      ] });
      render(<OpsPage />);
      const headings = await screen.findAllByRole('heading', { level: 2 });
      expect(headings.filter((h) => /^Opening$/.test(h.textContent))).toHaveLength(1);
      expect(screen.getByText('Machine flush')).toBeInTheDocument();
      expect(screen.getByText('Degrease hood')).toBeInTheDocument();
    });

    // Deliberately differs from the test above in BOTH case and trailing
    // whitespace at once ('Opening' vs 'opening ') so a fold-only or a
    // trim-only normalizer would still fail this — `normalizeCategory` does
    // both. Asserts the TOTAL heading count, not a filtered count: a version
    // that fails to fold would render two separate `<h2>`s ("Opening" and
    // "opening "), and a regex anchored on the exact-case string
    // `/^Opening$/` would still only match one of them, silently passing —
    // exactly the loose-matcher trap the brief warns about. Counting all
    // headings has no such blind spot.
    it('merges labels differing only in case or trailing space', async () => {
      getOpsToday.mockResolvedValue({ date: '2026-08-14', runs: [
        { id: 'r1', processId: 'p1', processName: 'Daily', entries: [entry({ taskId: 't1', label: 'Machine flush', category: 'opening', categoryLabel: 'Opening' })] },
        { id: 'r2', processId: 'p2', processName: 'Weekly', entries: [entry({ taskId: 't2', label: 'Degrease hood', category: 'opening-2', categoryLabel: 'opening ' })] },
      ] });
      render(<OpsPage />);
      const headings = await screen.findAllByRole('heading', { level: 2 });
      expect(headings).toHaveLength(1);
      // First-use wins the displayed spelling: process p1 used 'Opening'
      // first, so that's what renders, not p2's 'opening '.
      expect(headings[0].textContent).toBe('Opening');
      expect(screen.getByText('Machine flush')).toBeInTheDocument();
      expect(screen.getByText('Degrease hood')).toBeInTheDocument();
    });

    it('keeps a section no other process has', async () => {
      getOpsToday.mockResolvedValue({ date: '2026-08-14', runs: [
        { id: 'r1', processId: 'p1', processName: 'Daily', entries: [entry({ taskId: 't1', label: 'Machine flush', category: 'opening', categoryLabel: 'Opening' })] },
        { id: 'r2', processId: 'p2', processName: 'Supplier visits', entries: [entry({ taskId: 't2', label: 'Check supplier invoice', category: 'supplier-day', categoryLabel: 'Supplier day' })] },
      ] });
      render(<OpsPage />);
      const headings = await screen.findAllByRole('heading', { level: 2 });
      expect(headings.map((h) => h.textContent)).toEqual(['Opening', 'Supplier day']);
      expect(within(screen.getByTestId('ops-phase-supplier-day')).getByText('Check supplier invoice')).toBeInTheDocument();
    });

    // Insertion order and alphabetical order deliberately DISAGREE here
    // (first-use is Zebra, Apple, Middle; alphabetical would be Apple,
    // Middle, Zebra) so this cannot pass against a sort nobody wrote — a
    // fixture where the two orders happen to coincide would let an
    // accidental `.sort()` slip through undetected.
    it('orders sections by first use, then position within that process', async () => {
      getOpsToday.mockResolvedValue({ date: '2026-08-14', runs: [
        { id: 'r1', processId: 'p1', processName: 'Daily', entries: [
          entry({ taskId: 't1', label: 'Check zebra crossing sign', category: 'zebra', categoryLabel: 'Zebra checks' }),
          entry({ taskId: 't2', label: 'Check apple crates', category: 'apple', categoryLabel: 'Apple checks' }),
        ] },
        // p2 introduces 'Middle checks', a section neither p1 nor anything
        // seen so far has — it must land AFTER p1's two sections (first use
        // is later), not interleaved alphabetically between Apple and Zebra.
        { id: 'r2', processId: 'p2', processName: 'Weekly', entries: [
          entry({ taskId: 't3', label: 'Check middle shelf stock', category: 'middle', categoryLabel: 'Middle checks' }),
        ] },
      ] });
      render(<OpsPage />);
      const headings = await screen.findAllByRole('heading', { level: 2 });
      expect(headings.map((h) => h.textContent)).toEqual(['Zebra checks', 'Apple checks', 'Middle checks']);
    });
  });
});

// ADDITION beyond the brief (task-8 review round 2, Important 5): every test
// above only ever exercised `role: 'owner'`, and none of them clicked the
// Build tab — so both "the Build tab actually renders the builder" and "a
// cashier never sees it" had zero coverage. Proved by mutation before this
// fix existed: deleting the whole Build tab passed every OpsPage.test.jsx
// case, and so did deleting the `canBuild` role check — see task-8-report.md.
describe('Build tab (task-8 review round 2, Important 5)', () => {
  it('shows an owner the Build tab, and clicking it renders the process builder', async () => {
    getOpsToday.mockResolvedValue({ date: '2026-08-12', runs: [] });
    const user = userEvent.setup();
    render(<OpsPage />);
    await user.click(await screen.findByRole('button', { name: 'Build' }));
    // OpsBuilder-specific content, not a generic placeholder — proves the
    // real component mounted, not just that the tab visually switched.
    expect(await screen.findByRole('button', { name: /new process/i })).toBeInTheDocument();
  });

  it('hides the Build tab from a cashier, but not the rest of the page', async () => {
    // CHANGED with assigned tasks: the whole tab bar used to be gated on
    // canBuild, so a cashier saw no tabs at all. They now have their own
    // assigned jobs to hand in, and hiding the bar would hide their own work
    // — so Today and Tasks are offered to everyone and only Build is gated.
    // The original intent of this test (a cashier cannot reach the builder)
    // is unchanged and still asserted.
    setMockUser({ restaurantId: 'rest1', role: 'cashier' });
    getOpsToday.mockResolvedValue({ date: '2026-08-12', runs: [] });
    render(<OpsPage />);
    await screen.findByText(/no operations/i);
    expect(screen.queryByRole('button', { name: 'Build' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Today' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Tasks' })).toBeInTheDocument();
  });

  it('lists real people in the task composer, not just roles', async () => {
    // The regression this guards: listStaffNames returns the RAW axios
    // response, so reading it as an array left `staff.length` undefined and
    // the "A person" group never rendered — every task could only go to a
    // role. Two named people and six roles, so a count cannot pass by luck.
    setMockUser({ restaurantId: 'rest1', role: 'owner' });
    getOpsToday.mockResolvedValue({ date: '2026-08-12', runs: [] });
    listStaffNames.mockResolvedValue({ data: [
      { _id: 's1', name: 'Rajesh Kumar', role: 'kitchen' },
      { _id: 's2', name: 'Priya Sharma', role: 'manager' },
    ] });
    render(<OpsPage />);
    await userEvent.click(screen.getByRole('button', { name: 'Tasks' }));
    await userEvent.click(await screen.findByRole('button', { name: /new task/i }));

    const who = screen.getByLabelText(/who is it for/i);
    expect(within(who).getByRole('option', { name: 'Rajesh Kumar' })).toBeInTheDocument();
    expect(within(who).getByRole('option', { name: 'Priya Sharma' })).toBeInTheDocument();
    // Roles are still there alongside them.
    expect(within(who).getByRole('option', { name: 'Kitchen' })).toBeInTheDocument();
  });

  it('still offers roles when the people list fails to load', async () => {
    setMockUser({ restaurantId: 'rest1', role: 'owner' });
    getOpsToday.mockResolvedValue({ date: '2026-08-12', runs: [] });
    listStaffNames.mockRejectedValue(new Error('boom'));
    render(<OpsPage />);
    await userEvent.click(screen.getByRole('button', { name: 'Tasks' }));
    await userEvent.click(await screen.findByRole('button', { name: /new task/i }));

    const who = screen.getByLabelText(/who is it for/i);
    expect(within(who).getByRole('option', { name: 'Kitchen' })).toBeInTheDocument();
    expect(within(who).queryByRole('option', { name: 'Rajesh Kumar' })).not.toBeInTheDocument();
  });

  it('hides the Report tab from a cashier', async () => {
    // The per-person view names colleagues and their miss rates. That is
    // owner/manager reading, not floor reading — and the route agrees:
    // /ops/report goes through buildGate, not buildAccessGate.
    setMockUser({ restaurantId: 'rest1', role: 'cashier' });
    getOpsToday.mockResolvedValue({ date: '2026-08-12', runs: [] });
    render(<OpsPage />);
    await screen.findByText(/no operations/i);
    expect(screen.queryByRole('button', { name: 'Report' })).toBeNull();
    expect(getOpsReport).not.toHaveBeenCalled();
  });

  it('shows an owner the Report tab, and loads it only when opened', async () => {
    // Loading it on mount would put a 90-day aggregation behind every visit to
    // the Today screen.
    setMockUser({ restaurantId: 'rest1', role: 'owner' });
    getOpsToday.mockResolvedValue({ date: '2026-08-12', runs: [] });
    getOpsReport.mockResolvedValue({
      from: '2026-07-20', to: '2026-08-18',
      totals: { owed: 12, done: 9, rate: 75, neverFired: 2, autoDone: 0, onTime: 0, onTimeOf: 0, flagged: 0, resubmissions: 0, bySource: { checklist: 12, task: 0 } },
      people: [], unclaimed: [], tasks: [], trend: [], photos: [],
    });
    render(<OpsPage />);
    await screen.findByText(/no operations/i);
    expect(getOpsReport).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole('button', { name: 'Report' }));
    expect(await screen.findByText('75%')).toBeInTheDocument();
    expect(screen.getByTestId('never-fired')).toHaveTextContent('2');
  });

  it('offers a cashier no way to create or review a task', async () => {
    // The server refuses them on both routes; this is so the UI never implies
    // otherwise. Their own Mark-done control stays, which is the whole point.
    setMockUser({ restaurantId: 'rest1', role: 'cashier' });
    getOpsToday.mockResolvedValue({ date: '2026-08-12', runs: [] });
    listOpsTasks.mockResolvedValue({ date: '2026-08-12', tasks: [
      { _id: 't1', title: 'Wipe the counter', status: 'submitted', proof: 'none', assignee: { kind: 'role', role: 'cashier' }, photoUrls: [], history: [] },
    ] });
    render(<OpsPage />);
    await userEvent.click(screen.getByRole('button', { name: 'Tasks' }));
    expect(await screen.findByText('Wipe the counter')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /new task/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /send back/i })).toBeNull();
  });
});

// 9T-23 / 9T-24 / 9T-25 — undo a tick, several photos, camera or file.
describe('Ops today — undo and photos', () => {
  it('offers Undo only when the server says this caller may, and reopens the task', async () => {
    getOpsToday.mockResolvedValue(payload([
      entry({ taskId: 't1', label: 'Mine', status: 'done', doneByName: 'Me', canUndo: true }),
      entry({ taskId: 't2', label: 'Theirs', status: 'done', doneByName: 'Someone', canUndo: false }),
    ]));
    undoOpsEntry.mockResolvedValue({ ok: true });
    const user = userEvent.setup();
    render(<OpsPage />);
    await user.click(await screen.findByRole('button', { name: /undo mine/i }));
    expect(screen.queryByRole('button', { name: /undo theirs/i })).toBeNull();
    await waitFor(() => expect(undoOpsEntry).toHaveBeenCalledWith('rest1', 'r1', 't1'));
    expect(await screen.findByRole('button', { name: /mark mine done/i })).toBeInTheDocument();
  });

  it('shows the server error when an undo is refused', async () => {
    getOpsToday.mockResolvedValue(payload([entry({ status: 'done', canUndo: true })]));
    undoOpsEntry.mockRejectedValue({ response: { data: { error: "Only today's checklist can be changed." } } });
    const user = userEvent.setup();
    render(<OpsPage />);
    await user.click(await screen.findByRole('button', { name: /undo opening photo/i }));
    expect(await screen.findByText(/only today's checklist/i)).toBeInTheDocument();
  });

  it('uploads every picked photo and ticks with the whole list', async () => {
    getOpsToday.mockResolvedValue(payload([entry({ proof: 'photo' })]));
    uploadOpsPhoto.mockResolvedValueOnce({ url: 'https://x/1.jpg' }).mockResolvedValueOnce({ url: 'https://x/2.jpg' });
    const user = userEvent.setup();
    render(<OpsPage />);
    const a = new File(['a'], 'a.jpg', { type: 'image/jpeg' });
    const b = new File(['b'], 'b.jpg', { type: 'image/jpeg' });
    await user.upload(await screen.findByLabelText(/photo: take photo/i), a);
    await user.upload(screen.getByLabelText(/photo: choose file/i), b);
    await user.click(screen.getByRole('button', { name: /mark opening photo done/i }));
    await waitFor(() => expect(tickOpsEntry).toHaveBeenCalledWith(
      'rest1', 'r1', 't1', { photoUrls: ['https://x/1.jpg', 'https://x/2.jpg'] }));
  });

  it('shows every photo on a done task, and still shows a legacy single photoUrl', async () => {
    getOpsToday.mockResolvedValue(payload([
      entry({ taskId: 't1', label: 'Many', proof: 'photo', status: 'done', photoUrls: ['https://x/1.jpg', 'https://x/2.jpg'], photoUrl: 'https://x/1.jpg' }),
    ]));
    render(<OpsPage />);
    expect(await screen.findByRole('link', { name: /view photo 1/i })).toHaveAttribute('href', 'https://x/1.jpg');
    expect(screen.getByRole('link', { name: /view photo 2/i })).toHaveAttribute('href', 'https://x/2.jpg');
  });
});
