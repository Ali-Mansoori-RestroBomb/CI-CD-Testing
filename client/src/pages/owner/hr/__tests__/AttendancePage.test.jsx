import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../../../../api/hr.js', () => ({
  getDay: vi.fn(),
  patchDay: vi.fn(),
  reopenDay: vi.fn(),
  getRange: vi.fn(),
  listPeople: vi.fn(),
  saveEmployment: vi.fn(),
  // ADDITION (task-13): MarksReviewTab (rendered by the new "Self-marking"
  // tab) imports listMarks from this same module. Without a mock here it
  // resolves to `undefined` — harmless for every OTHER test in this file,
  // which never switches to that tab, but the task-13 block below calls it.
  listMarks: vi.fn(),
}));

// DEVIATION from the brief's Step 1 listing, added while implementing this
// task (see task-15-report.md): every sibling owner-page test that reads
// `restaurantId`/`role` off the auth store mocks it this same way (see
// OpsPage.test.jsx) — real localStorage is empty in this environment, so
// without this mock `user` is null, `restaurantId` is `undefined`, and
// `role` is `undefined`. That broke two assertions here that only make sense
// against an authenticated owner: "marking someone absent saves that person
// only" expects `expect.anything()` as patchDay's first argument, which
// Vitest's own `Anything` matcher never matches against `undefined`
// (reproduced verbatim: `Received: [undefined, "2026-08-18", [...]]`); and
// "a locked day ... offers re-open" expects the owner-only Re-open control,
// which an unauthenticated `role` cannot show without abandoning "show it
// only to owners" (task-15-brief.md's contract detail) altogether.
//
// EXTENDED (task-15 review, Important 2): `role` is now mutable via
// `vi.hoisted` rather than baked into the factory — exactly the pattern
// `OpsPage.test.jsx` uses for its own "Build tab (task-8 review round 2,
// Important 5)" block, added there because mutation testing proved deleting
// the analogous `canBuild` role check passed every existing test in that
// file. Every test here still gets `role: 'owner'` by default (reset in
// `beforeEach`); the "Re-open gate" block below swaps it to exercise the
// non-owner branch, which no test in this file had before.
const { getMockUser, setMockUser } = vi.hoisted(() => {
  let user = { restaurantId: 'rest1', role: 'owner' };
  return { getMockUser: () => user, setMockUser: (u) => { user = u; } };
});
vi.mock('../../../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ user: getMockUser() }),
}));

import * as hrApi from '../../../../api/hr.js';
import AttendancePage from '../AttendancePage.jsx';

// Wrapped in MemoryRouter: the needsSetup banner's "Set up now" link is a
// react-router <Link> (fixed from a plain <a>, which forced a full page
// reload in this SPA), and <Link> throws when rendered outside a Router.
const renderPage = () => render(<MemoryRouter><AttendancePage /></MemoryRouter>);

const day = (over = {}) => ({
  date: '2026-08-18',
  status: 'draft',
  entries: [
    { staffId: 'S1', status: 'present', inTime: '09:00', outTime: null, shiftCount: null, incomplete: false },
    { staffId: 'S2', status: 'week_off', inTime: null, outTime: null, shiftCount: null, incomplete: false },
  ],
  needsSetup: [],
  ...over,
});

beforeEach(() => {
  // resetAllMocks, not clearAllMocks: `clear` wipes call history but leaves
  // any UNCONSUMED `mockResolvedValueOnce` queued, so a test that sets up two
  // responses and only uses one leaks the second into whichever test runs
  // next. That makes failures order-dependent and maddening to diagnose.
  vi.resetAllMocks();
  hrApi.listPeople.mockResolvedValue([
    { staffId: 'S1', name: 'Ramesh', role: 'kitchen', employment: { dutyStart: '09:00' } },
    { staffId: 'S2', name: 'Sunita', role: 'cashier', employment: { dutyStart: '09:00' } },
  ]);
  // Reset to the default every test in this file (before the "Re-open gate"
  // block) relied on implicitly — a test that calls `setMockUser` must not
  // leak its role into whichever test runs next.
  setMockUser({ restaurantId: 'rest1', role: 'owner' });
});

describe('AttendancePage', () => {
  test('shows each person with their prefilled status', async () => {
    hrApi.getDay.mockResolvedValue(day());
    renderPage();
    expect(await screen.findByText('Ramesh')).toBeInTheDocument();
    expect(await screen.findByText('Sunita')).toBeInTheDocument();
  });

  test('warns about team members with no employment record', async () => {
    hrApi.getDay.mockResolvedValue(day({ needsSetup: [{ staffId: 'S9', name: 'Unset' }] }));
    renderPage();
    expect(await screen.findByText(/no employment details/i)).toBeInTheDocument();
  });

  test('marking someone absent saves that person only', async () => {
    hrApi.getDay.mockResolvedValue(day());
    hrApi.patchDay.mockResolvedValue(day());
    renderPage();
    await screen.findByText('Ramesh');
    await userEvent.click(screen.getByRole('button', { name: /mark ramesh absent/i }));
    await waitFor(() => expect(hrApi.patchDay).toHaveBeenCalledWith(
      expect.anything(), '2026-08-18', [{ staffId: 'S1', status: 'absent' }]
    ));
  });

  test('a locked day is read-only and offers re-open', async () => {
    hrApi.getDay.mockResolvedValue(day({ status: 'locked' }));
    renderPage();
    expect(await screen.findByRole('button', { name: /re-open/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /mark ramesh absent/i })).not.toBeInTheDocument();
  });
});

// ADDITION (task-15 review, Important 2): the test above only ever proves an
// owner sees Re-open — it says nothing about a non-owner NOT seeing it, so a
// deleted role check at AttendancePage.jsx would pass every case above
// unnoticed. Mirrors `OpsPage.test.jsx`'s "Build tab (task-8 review round 2,
// Important 5)" block, which exists for the identical reason on that page's
// own `canBuild` check.
describe('Re-open gate (task-15 review, Important 2)', () => {
  test('hides Re-open from a non-owner on a locked day', async () => {
    setMockUser({ restaurantId: 'rest1', role: 'manager' });
    hrApi.getDay.mockResolvedValue(day({ status: 'locked' }));
    renderPage();
    // Wait for the locked day to actually render (Ramesh's read-only status
    // badge) before asserting an absence — otherwise a still-loading page
    // would pass this assertion for the wrong reason.
    expect(await screen.findByText('Ramesh')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /re-open/i })).toBeNull();
  });
});

// ADDITION (task-15 review round 2 — the gap flagged in task-15-report.md's
// Finding 1 fix, which the reviewer correctly refused to wave through: a
// process argument ("the fix instruction named two findings") doesn't hold
// up against what the bug actually was). Nothing else here ever calls a
// rejecting `patchDay`, so a future edit that drops AttendanceRow's `if
// (!ok)` branch, or that changes `handleFieldSave` to swallow the error and
// return `undefined` instead of `false`, would pass every other test in this
// file clean while reintroducing "shows unsaved data as saved" on a surface
// that feeds payroll.
describe('revert-on-failure (task-15 review round 2)', () => {
  test('reverts the in-time input to its original value when the save fails', async () => {
    hrApi.getDay.mockResolvedValue(day());
    hrApi.patchDay.mockRejectedValue(new Error('network error'));
    renderPage();
    await screen.findByText('Ramesh');

    // Ramesh's in-time input is prefilled '09:00' (Sunita's is empty — she's
    // week_off) — unique enough to grab the right element by its starting
    // display value before it changes.
    const inTimeInput = screen.getByDisplayValue('09:00');
    fireEvent.change(inTimeInput, { target: { value: '10:30' } });
    fireEvent.blur(inTimeInput);

    // Wait for the row's error text, not just for patchDay to have been
    // called — this proves the save was actually awaited through to its
    // rejection (and the revert branch had a chance to run) rather than the
    // assertion below racing ahead of the promise.
    await screen.findByText(/could not save this change/i);

    await waitFor(() => expect(inTimeInput.value).toBe('09:00'));
  });
});

describe('AttendancePage — leave type', () => {
  // The model carries leaveType, patchDay validates it, and the spec commits
  // to recording what KIND of leave a day was — but nothing could write it.
  // leavePaid stays null on purpose: project C's rules decide whether a leave
  // day is paid, and C ships the override alongside the rules it overrides.
  const leaveDay = (over = {}) => day({
    entries: [
      { staffId: 'S1', status: 'leave', leaveType: 'sick', leavePaid: null, inTime: null, outTime: null, shiftCount: null, incomplete: false },
    ],
    ...over,
  });

  test('marking someone on leave defaults the type rather than leaving it unset', async () => {
    hrApi.getDay.mockResolvedValue(day());
    hrApi.patchDay.mockResolvedValue(day());
    renderPage();
    await screen.findByText('Ramesh');
    await userEvent.click(screen.getByRole('button', { name: /mark ramesh leave/i }));
    await waitFor(() => expect(hrApi.patchDay).toHaveBeenCalledWith(
      expect.anything(), '2026-08-18', [{ staffId: 'S1', status: 'leave', leaveType: 'casual' }]
    ));
  });

  test('a row already on leave offers the type, and changing it sends only that field', async () => {
    hrApi.getDay.mockResolvedValue(leaveDay());
    hrApi.patchDay.mockResolvedValue(leaveDay());
    renderPage();
    await screen.findByText('Ramesh');
    const select = screen.getByLabelText(/leave type for ramesh/i);
    expect(select).toHaveValue('sick');
    await userEvent.selectOptions(select, 'earned');
    await waitFor(() => expect(hrApi.patchDay).toHaveBeenCalledWith(
      expect.anything(), '2026-08-18', [{ staffId: 'S1', leaveType: 'earned' }]
    ));
  });

  test('no leave-type control on a row that is not on leave', async () => {
    hrApi.getDay.mockResolvedValue(day());
    renderPage();
    await screen.findByText('Ramesh');
    expect(screen.queryByLabelText(/leave type for ramesh/i)).not.toBeInTheDocument();
  });
});

describe('AttendancePage — a day that locks underneath an open page', () => {
  // The server 409s a write to a locked day. Without re-reading, the page goes
  // on offering controls that will keep failing, and the manager cannot tell
  // that the day is now history rather than that their edit is broken.
  test('re-reads the day on 409 so the page becomes read-only', async () => {
    hrApi.getDay
      .mockResolvedValueOnce(day())
      .mockResolvedValueOnce(day({ status: 'locked' }));
    hrApi.patchDay.mockRejectedValue({ response: { status: 409, data: { error: 'This day is locked. Ask the owner to re-open it.' } } });

    renderPage();
    await screen.findByText('Ramesh');
    await userEvent.click(screen.getByRole('button', { name: /mark ramesh absent/i }));

    await waitFor(() => expect(hrApi.getDay).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: /mark ramesh absent/i })).not.toBeInTheDocument()
    );
  });

  test('does not re-read on an ordinary save failure', async () => {
    hrApi.getDay.mockResolvedValue(day());
    hrApi.patchDay.mockRejectedValue({ response: { status: 500, data: { error: 'boom' } } });

    renderPage();
    await screen.findByText('Ramesh');
    await userEvent.click(screen.getByRole('button', { name: /mark ramesh absent/i }));

    await screen.findByText(/boom/i);
    expect(hrApi.getDay).toHaveBeenCalledTimes(1);
  });
});

describe('AttendancePage — month view', () => {
  const monthPayload = {
    from: '2026-08-01',
    to: '2026-08-31',
    days: [
      { date: '2026-08-17', status: 'locked', entries: [{ staffId: 'S1', status: 'present' }, { staffId: 'S2', status: 'absent' }] },
      { date: '2026-08-18', status: 'draft', entries: [{ staffId: 'S1', status: 'week_off' }] },
    ],
  };

  test('fetches the range and shows each person against the days', async () => {
    hrApi.getDay.mockResolvedValue(day());
    hrApi.getRange.mockResolvedValue(monthPayload);

    renderPage();
    await screen.findByText('Ramesh');
    await userEvent.click(screen.getByRole('button', { name: /month/i }));

    await waitFor(() => expect(hrApi.getRange).toHaveBeenCalled());
    // People down the side, both of them, in the grid.
    expect(await screen.findByText('Sunita')).toBeInTheDocument();
  });

  test('surfaces a month-view failure instead of rendering an empty grid', async () => {
    hrApi.getDay.mockResolvedValue(day());
    hrApi.getRange.mockRejectedValue({ response: { data: { error: 'month blew up' } } });

    renderPage();
    await screen.findByText('Ramesh');
    await userEvent.click(screen.getByRole('button', { name: /month/i }));

    expect(await screen.findByText(/month blew up/i)).toBeInTheDocument();
  });
});

// ADDITION (task-13): the Self-marking tab (MarksReviewTab) — the plan never
// mentioned extending this file, but the tab is added to AttendancePage.jsx
// here, so a test that never touched it would leave the whole surface
// unverified. Two marks, deliberately in REFUSED-then-OK order — the exact
// order attendanceMarks.controller.js's server-side VERDICT_RANK sort
// produces — because the entire point of this screen is that the exception
// sorts first; a test that only checked "both names render" would pass even
// if a future edit re-sorted the list alphabetically (Ramesh before Sunita)
// or by recency, silently burying the refused mark below the fold.
describe('AttendancePage — Self-marking tab (task-13)', () => {
  const marksDay = (over = {}) => ({
    marks: [
      {
        id: 'm1', staffId: 'S2', name: 'Sunita',
        date: '2026-09-20T00:00:00.000Z', at: '2026-09-20T10:05:00.000Z',
        kind: 'in', verdict: 'outside_fence', accepted: false,
        distanceMeters: 340, accuracy: 15,
        selfieUrl: 'https://cdn.example/sunita.jpg', deviceId: 'tab-1',
      },
      {
        id: 'm2', staffId: 'S1', name: 'Ramesh',
        date: '2026-09-20T00:00:00.000Z', at: '2026-09-20T09:00:00.000Z',
        kind: 'in', verdict: 'ok', accepted: true,
        distanceMeters: 4, accuracy: 8,
        selfieUrl: 'https://cdn.example/ramesh.jpg', deviceId: 'tab-1',
      },
    ],
    ...over,
  });

  test('renders marks in the order the server returned them — refused first', async () => {
    hrApi.getDay.mockResolvedValue(day());
    hrApi.listMarks.mockResolvedValue(marksDay());

    renderPage();
    await screen.findByText('Ramesh');
    await userEvent.click(screen.getByRole('button', { name: /self-marking/i }));

    const rows = await screen.findAllByRole('listitem');
    // Sunita (outside_fence, refused) must lead — Ramesh (ok) follows. If the
    // component ever re-sorted this list itself (e.g. alphabetically or by
    // time), Ramesh would land first and this would fail.
    expect(rows[0]).toHaveTextContent('Sunita');
    expect(rows[0]).toHaveTextContent(/refused/i);
    expect(rows[1]).toHaveTextContent('Ramesh');
  });

  test('an empty result reads as "no marks", not silently as nothing', async () => {
    hrApi.getDay.mockResolvedValue(day());
    hrApi.listMarks.mockResolvedValue({ marks: [] });

    renderPage();
    await screen.findByText('Ramesh');
    await userEvent.click(screen.getByRole('button', { name: /self-marking/i }));

    expect(await screen.findByText(/no self-marks on this day/i)).toBeInTheDocument();
  });

  test('a failed fetch shows an error, not the same empty state as a real zero-mark day', async () => {
    hrApi.getDay.mockResolvedValue(day());
    hrApi.listMarks.mockRejectedValue({ response: { data: { error: 'marks endpoint blew up' } } });

    renderPage();
    await screen.findByText('Ramesh');
    await userEvent.click(screen.getByRole('button', { name: /self-marking/i }));

    // The failure message must show...
    expect(await screen.findByText(/marks endpoint blew up/i)).toBeInTheDocument();
    // ...and the empty-state copy must NOT also be on screen — a silently
    // swallowed rejection that fell through to marks === [] would show both,
    // or would show the empty text instead of the error.
    expect(screen.queryByText(/no self-marks on this day/i)).not.toBeInTheDocument();
  });

  test('a purged selfie renders an honest placeholder, never a broken image', async () => {
    hrApi.getDay.mockResolvedValue(day());
    hrApi.listMarks.mockResolvedValue(marksDay({
      marks: [{
        id: 'm3', staffId: 'S1', name: 'Ramesh',
        date: '2026-09-20T00:00:00.000Z', at: '2026-09-20T09:00:00.000Z',
        kind: 'in', verdict: 'ok', accepted: true,
        distanceMeters: 4, accuracy: 8,
        selfieUrl: null, deviceId: 'tab-1',
      }],
    }));

    const { container } = renderPage();
    await screen.findByText('Ramesh');
    await userEvent.click(screen.getByRole('button', { name: /self-marking/i }));

    await screen.findByText('Ramesh', { selector: 'button' });
    expect(screen.getByText(/expired/i)).toBeInTheDocument();
    // NOT queryByRole('img'): the production <img> carries alt="", which maps
    // to role `presentation`, so the role query never matched it and this
    // assertion passed whether or not an <img> was rendered. Query the DOM.
    expect(container.querySelector('img')).toBeNull();
  });

  test('opening a person drills into their trailing history with staffId + a date range', async () => {
    hrApi.getDay.mockResolvedValue(day());
    hrApi.listMarks.mockResolvedValueOnce(marksDay());
    hrApi.listMarks.mockResolvedValueOnce({
      marks: [{
        id: 'm2', staffId: 'S1', name: 'Ramesh',
        date: '2026-09-20T00:00:00.000Z', at: '2026-09-20T09:00:00.000Z',
        kind: 'in', verdict: 'ok', accepted: true,
        distanceMeters: 4, accuracy: 8,
        selfieUrl: 'https://cdn.example/ramesh.jpg', deviceId: 'tab-1',
      }],
    });

    renderPage();
    await screen.findByText('Ramesh');
    await userEvent.click(screen.getByRole('button', { name: /self-marking/i }));
    await userEvent.click(await screen.findByText('Ramesh', { selector: 'button' }));

    expect(await screen.findByText(/ramesh.*last 30 days/i)).toBeInTheDocument();
    await waitFor(() => expect(hrApi.listMarks).toHaveBeenCalledTimes(2));
    expect(hrApi.listMarks).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ staffId: 'S1', from: expect.any(String), to: expect.any(String) }),
    );
  });

  // The fence refuses only when `distance - accuracy > fenceMeters`, so a
  // mark 4,000 m away reads "In range" when the device claimed ±5,000 m.
  // Without the accuracy on the row, the screen shows that contradiction with
  // no explanation anywhere on the page — and an owner cannot tell a poor
  // indoor fix from someone sending a generous accuracy from home. This
  // screen is the design's only detection mechanism.
  test('a mark shows the accuracy that let it through, beside the distance', async () => {
    hrApi.getDay.mockResolvedValue(day());
    hrApi.listMarks.mockResolvedValue(marksDay({
      marks: [{
        id: 'm9', staffId: 'S1', name: 'Ramesh',
        date: '2026-09-20T00:00:00.000Z', at: '2026-09-20T09:00:00.000Z',
        kind: 'in', verdict: 'ok', accepted: true,
        distanceMeters: 4000, accuracy: 5000,
        selfieUrl: 'https://cdn.example/ramesh.jpg', deviceId: 'tab-1',
      }],
    }));

    renderPage();
    await screen.findByText('Ramesh');
    await userEvent.click(screen.getByRole('button', { name: /self-marking/i }));

    expect(await screen.findByText(/4000 m away/i)).toBeInTheDocument();
    expect(screen.getByText(/5000 m accuracy/i)).toBeInTheDocument();
  });

  // The 30-day drill-down inherited the endpoint's refused-first ordering,
  // which is right for the day list and wrong here: this view exists to make
  // thirty near-identical selfies visible, and out of date order a sequence
  // is not a sequence.
  test('the per-person history is ordered by date, newest first, not by verdict', async () => {
    hrApi.getDay.mockResolvedValue(day());
    hrApi.listMarks.mockResolvedValueOnce(marksDay());
    // As the endpoint returns them: the REFUSED older mark sorts first.
    hrApi.listMarks.mockResolvedValueOnce({
      marks: [
        {
          id: 'h1', staffId: 'S1', name: 'Ramesh',
          date: '2026-09-02T00:00:00.000Z', at: '2026-09-02T09:00:00.000Z',
          kind: 'in', verdict: 'outside_fence', accepted: false,
          distanceMeters: 900, accuracy: 10,
          selfieUrl: 'https://cdn.example/a.jpg', deviceId: 'tab-1',
        },
        {
          id: 'h2', staffId: 'S1', name: 'Ramesh',
          date: '2026-09-18T00:00:00.000Z', at: '2026-09-18T09:00:00.000Z',
          kind: 'in', verdict: 'ok', accepted: true,
          distanceMeters: 4, accuracy: 8,
          selfieUrl: 'https://cdn.example/b.jpg', deviceId: 'tab-1',
        },
      ],
    });

    const { container } = renderPage();
    await screen.findByText('Ramesh');
    await userEvent.click(screen.getByRole('button', { name: /self-marking/i }));
    await userEvent.click(await screen.findByText('Ramesh', { selector: 'button' }));

    await screen.findByText(/ramesh.*last 30 days/i);
    await waitFor(() => expect(container.querySelectorAll('figcaption').length).toBe(2));
    const captions = [...container.querySelectorAll('figcaption')].map((n) => n.textContent);
    assertOrder(captions);
  });
});

/** 09-18 must come before 09-02 — newest first. Asserted on the rendered
 *  order, not on the array, because the array is what the endpoint handed us
 *  and the sort is the thing under test. */
function assertOrder(captions) {
  expect(captions[0]).toMatch(/09-18/);
  expect(captions[1]).toMatch(/09-02/);
}

describe('AttendancePage — day register UX', () => {
  const ymd = (d) => d.toLocaleDateString('en-CA');

  test('summary chips count each status and filter the list to one', async () => {
    hrApi.getDay.mockResolvedValue(day());
    renderPage();
    await screen.findByText('Ramesh');

    const weekOffChip = screen.getByRole('button', { name: /show week off only/i });
    expect(weekOffChip).toHaveTextContent('1');
    await userEvent.click(weekOffChip);
    expect(screen.queryByText('Ramesh')).not.toBeInTheDocument();
    expect(screen.getByText('Sunita')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /show week off only/i }));
    expect(screen.getByText('Ramesh')).toBeInTheDocument();
  });

  test('a filtered row does not vanish when its status is corrected', async () => {
    hrApi.getDay.mockResolvedValue(day());
    hrApi.patchDay.mockResolvedValue(day({
      entries: [
        { staffId: 'S1', status: 'present', inTime: '09:00', outTime: null, shiftCount: null, incomplete: false },
        { staffId: 'S2', status: 'present', inTime: '09:00', outTime: null, shiftCount: null, incomplete: false },
      ],
    }));
    renderPage();
    await screen.findByText('Sunita');
    await userEvent.click(screen.getByRole('button', { name: /show week off only/i }));
    await userEvent.click(screen.getByRole('button', { name: /mark sunita present/i }));
    await waitFor(() => expect(hrApi.patchDay).toHaveBeenCalled());
    expect(screen.getByText('Sunita')).toBeInTheDocument();
  });

  test('previous-day arrow loads yesterday; next-day is disabled on today', async () => {
    hrApi.getDay.mockResolvedValue(day());
    renderPage();
    await screen.findByText('Ramesh');
    expect(screen.getByRole('button', { name: /next day/i })).toBeDisabled();

    await userEvent.click(screen.getByRole('button', { name: /previous day/i }));
    const y = new Date();
    y.setDate(y.getDate() - 1);
    await waitFor(() => expect(hrApi.getDay).toHaveBeenLastCalledWith('rest1', ymd(y)));
    expect(screen.getByRole('button', { name: /^today$/i })).toBeInTheDocument();
  });

  test('a week-off row offers no time inputs', async () => {
    hrApi.getDay.mockResolvedValue(day());
    renderPage();
    await screen.findByText('Sunita');
    expect(screen.getByLabelText(/in time for ramesh/i)).toBeInTheDocument();
    expect(screen.queryByLabelText(/in time for sunita/i)).not.toBeInTheDocument();
  });

  test('flags a late arrival against the usual start time', async () => {
    hrApi.getDay.mockResolvedValue(day({
      entries: [{ staffId: 'S1', status: 'present', inTime: '09:20', outTime: null, shiftCount: null, incomplete: false }],
    }));
    renderPage();
    expect(await screen.findByText(/20 min late/i)).toBeInTheDocument();
  });

  test('confirms a successful save on the row', async () => {
    hrApi.getDay.mockResolvedValue(day());
    hrApi.patchDay.mockResolvedValue(day());
    renderPage();
    await screen.findByText('Ramesh');
    await userEvent.click(screen.getByRole('button', { name: /mark ramesh absent/i }));
    expect(await screen.findByText(/saved/i)).toBeInTheDocument();
  });
});
