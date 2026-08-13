import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('../../../api/ops.js', () => ({
  getOpsToday: vi.fn(),
  tickOpsEntry: vi.fn(),
  uploadOpsPhoto: vi.fn(),
  // ADDED (task-8 review round 2, Important 5): OpsPage.jsx now statically
  // renders <OpsBuilder> on the Build tab, and OpsBuilder imports these four
  // from this same module — unmocked, clicking Build would call `undefined`
  // as a function the moment the tab actually mounted it.
  listOpsProcesses: vi.fn(),
  createOpsProcess: vi.fn(),
  updateOpsProcess: vi.fn(),
  deleteOpsProcess: vi.fn(),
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

import { getOpsToday, tickOpsEntry, listOpsProcesses } from '../../../api/ops.js';
import { listStaffNames } from '../../../api/staff.js';
import OpsPage from '../OpsPage.jsx';

const entry = (over = {}) => ({
  taskId: 't1', label: 'Opening photo', phase: 'opening', proof: 'none',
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
  // REWRITTEN (task-7 review, Important 4). The original version's three
  // assertions all matched task LABELS ("Opening photo", "Closing clean"),
  // never the phase headings — proved by mutation: replacing the `phases`
  // memo with a single flat group (no sections, no counts, no ordering) left
  // the original version green on all 3 of its assertions (see
  // task-7-report.md's Round-2 section for the observed output). This
  // version targets `<h2>` headings by ROLE (a task label is a `<p>`, so it
  // can never satisfy `getByRole('heading', ...)`), and asserts the actual
  // behaviour the test's own name promises: fixed ordering and a real
  // done/total count per section.
  it('groups tasks by phase, in the fixed order, with a real done/total count each', async () => {
    getOpsToday.mockResolvedValue(payload([
      // Deliberately out of PHASE_ORDER (closing, opening, during) — the
      // rendered order must come from the fixed order, not input order.
      entry({ taskId: 't1', label: 'Closing clean', phase: 'closing', status: 'done', doneByName: 'Ramesh' }),
      entry({ taskId: 't2', label: 'Opening photo', phase: 'opening' }),
      entry({ taskId: 't3', label: 'Midday stock check', phase: 'during' }),
    ]));
    render(<OpsPage />);

    const headings = await screen.findAllByRole('heading', { level: 2 });
    expect(headings.map((h) => h.textContent)).toEqual(['Opening', 'During the day', 'Closing']);

    // Each task renders under ITS OWN section, not just somewhere on the page.
    expect(within(screen.getByTestId('ops-phase-opening')).getByText('Opening photo')).toBeInTheDocument();
    expect(within(screen.getByTestId('ops-phase-during')).getByText('Midday stock check')).toBeInTheDocument();
    expect(within(screen.getByTestId('ops-phase-closing')).getByText('Closing clean')).toBeInTheDocument();

    // Real per-phase counts: Closing has its one task done; the other two
    // sections have their one task still pending.
    expect(within(screen.getByTestId('ops-phase-closing')).getByText('1/1')).toBeInTheDocument();
    expect(within(screen.getByTestId('ops-phase-opening')).getByText('0/1')).toBeInTheDocument();
    expect(within(screen.getByTestId('ops-phase-during')).getByText('0/1')).toBeInTheDocument();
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
  // today, a merged phase view gives no hint which checklist a task came
  // from unless the process name is shown.
  it('tags each task with its process name when more than one process runs today', async () => {
    getOpsToday.mockResolvedValue({
      date: '2026-08-12',
      runs: [
        { id: 'r1', processId: 'p1', processName: 'Daily operations', entries: [entry({ taskId: 't1', label: 'Opening photo' })] },
        { id: 'r2', processId: 'p2', processName: 'Weekly deep clean', entries: [entry({ taskId: 't2', label: 'Scrub the fryer', phase: 'closing' })] },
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

  it('hides the Build tab from a cashier entirely', async () => {
    setMockUser({ restaurantId: 'rest1', role: 'cashier' });
    getOpsToday.mockResolvedValue({ date: '2026-08-12', runs: [] });
    render(<OpsPage />);
    await screen.findByText(/no operations/i);
    expect(screen.queryByRole('button', { name: 'Build' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Today' })).toBeNull();
  });
});
