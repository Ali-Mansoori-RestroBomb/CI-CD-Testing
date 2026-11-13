import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import { Routes, Route } from 'react-router-dom';
import userEvent from '@testing-library/user-event';
import { withSession, ME } from './helpers.jsx';
import { getLocation } from '../../../services/nativeBridge.js';

const MANAGER = { ...ME, id: 'm1', name: 'Mira', role: 'manager', isManager: true };
const SUPERVISOR = { ...MANAGER, role: 'supervisor' };

const { api } = vi.hoisted(() => ({
  api: {
    team: {
      today: vi.fn(), mark: vi.fn(),
      leave: { list: vi.fn(), approve: vi.fn(), reject: vi.fn() },
      advance: { list: vi.fn(), approve: vi.fn(), reject: vi.fn() },
      register: { getDay: vi.fn(), patchDay: vi.fn() },
      ops: { board: vi.fn(), tasks: vi.fn(), createTask: vi.fn(), updateTask: vi.fn(), reviewTask: vi.fn(), staffNames: vi.fn() },
    },
  },
}));
vi.mock('../../../api/staffApp.js', async (orig) => ({ ...(await orig()), staffApp: api }));
vi.mock('../../../services/nativeBridge.js', () => ({ getLocation: vi.fn() }));
vi.mock('../../kiosk/SelfieCapture', () => ({
  default: ({ title, onCapture }) => (
    <div data-testid="camera"><span>{title}</span><button type="button" onClick={() => onCapture(new Blob(['x']))}>Snap</button></div>
  ),
}));

import TeamTodayPage from '../team/TeamTodayPage.jsx';
import TeamPage from '../team/TeamPage.jsx';
import { groupBoard } from '../team/opsBoard.js';
import TeamOpsPage from '../team/TeamOpsPage.jsx';
import ApprovalsPage from '../team/ApprovalsPage.jsx';

const PEOPLE = [
  { staffId: 'a', name: 'Anil', role: 'cashier', status: 'in', inTime: '09:20', outTime: null, timing: { lateMinutes: 20, onTimeIn: false } },
  { staffId: 'b', name: 'Bela', role: 'kitchen', status: 'not_in', inTime: null, outTime: null, timing: {} },
  { staffId: 'c', name: 'Chet', role: 'kitchen', status: 'leave', inTime: null, outTime: null, timing: {} },
  { staffId: 'd', name: 'Dina', role: 'cashier', status: 'week_off', inTime: null, outTime: null, timing: {} },
  { staffId: 'm1', name: 'Mira', role: 'manager', status: 'not_in', inTime: null, outTime: null, timing: {} },
];

beforeEach(() => {
  vi.resetAllMocks();
  getLocation.mockResolvedValue({ lat: 1, lng: 2, accuracy: 5, isMock: false });
  api.team.today.mockResolvedValue({ people: PEOPLE });
  api.team.leave.list.mockResolvedValue([]);
  api.team.advance.list.mockResolvedValue([]);
});

describe('TeamTodayPage', () => {
  test('groups people into In / Not in / Leave / Week off with a late badge', async () => {
    render(withSession(<TeamTodayPage />, MANAGER));
    for (const h of ['In', 'Not in', 'Leave', 'Week off']) {
      expect(await screen.findByRole('heading', { name: new RegExp(`^${h} \\(`) })).toBeInTheDocument();
    }
    const anil = screen.getByText('Anil').closest('li');
    expect(within(anil).getByText('20 min late')).toBeInTheDocument();
    expect(within(screen.getByText('Chet').closest('li')).queryByRole('button', { name: /mark/i })).toBeNull();
  });

  test('the manager has no Mark button on their own row', async () => {
    render(withSession(<TeamTodayPage />, MANAGER));
    await screen.findByText('Mira');
    expect(within(screen.getByText('Mira').closest('li')).queryByRole('button', { name: /mark/i })).toBeNull();
  });

  test('Mark for someone needs a reason before the camera opens', async () => {
    render(withSession(<TeamTodayPage />, MANAGER));
    const bela = (await screen.findByText('Bela')).closest('li');
    await userEvent.click(within(bela).getByRole('button', { name: /mark in/i }));
    expect(screen.queryByTestId('camera')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: /open camera/i }));
    expect(await screen.findByText('Say why you are marking for them (at least 3 characters)')).toBeInTheDocument();
    expect(screen.queryByTestId('camera')).toBeNull();
    await userEvent.type(screen.getByLabelText('Reason'), 'Phone is dead');
    await userEvent.click(screen.getByRole('button', { name: /open camera/i }));
    expect(await screen.findByTestId('camera')).toBeInTheDocument();
  });

  test('a captured photo posts staffId, kind, reason and location; a refusal shows the same copy as Home', async () => {
    api.team.mark.mockResolvedValue({ accepted: false, verdict: 'outside_fence', distanceMeters: 142.4 });
    render(withSession(<TeamTodayPage />, MANAGER));
    const bela = (await screen.findByText('Bela')).closest('li');
    await userEvent.click(within(bela).getByRole('button', { name: /mark in/i }));
    await userEvent.type(screen.getByLabelText('Reason'), 'Phone is dead');
    await userEvent.click(screen.getByRole('button', { name: /open camera/i }));
    await userEvent.click(await screen.findByRole('button', { name: 'Snap' }));
    await waitFor(() => expect(api.team.mark).toHaveBeenCalledWith(expect.objectContaining({
      staffId: 'b', kind: 'in', reason: 'Phone is dead', loc: expect.objectContaining({ lat: 1 }),
    })));
    expect(await screen.findByText("You're 142 m from the shop — marks only work at the shop")).toBeInTheDocument();
  });

  test('a manager can fix a record; a supervisor cannot', async () => {
    api.team.register.getDay.mockResolvedValue({ status: 'draft', entries: [{ staffId: 'a', name: 'Anil', status: 'present', inTime: '09:20', outTime: null }] });
    api.team.register.patchDay.mockResolvedValue({});
    const { unmount } = render(withSession(<TeamTodayPage />, MANAGER));
    const anil = (await screen.findByText('Anil')).closest('li');
    await userEvent.click(within(anil).getByRole('button', { name: /fix record/i }));
    await userEvent.selectOptions(await screen.findByLabelText('Status'), 'absent');
    await userEvent.click(screen.getByRole('button', { name: /save/i }));
    await waitFor(() => expect(api.team.register.patchDay).toHaveBeenCalledWith(expect.any(String), [expect.objectContaining({ staffId: 'a', status: 'absent' })]));
    unmount();
    render(withSession(<TeamTodayPage />, SUPERVISOR));
    await screen.findByText('Anil');
    expect(screen.queryByRole('button', { name: /fix record/i })).toBeNull();
  });
});

describe('ApprovalsPage', () => {
  const leaveRow = { _id: 'l1', staffId: 'a', name: 'Anil', fromYmd: '2026-10-25', toYmd: '2026-10-26', leaveType: 'casual', reason: 'Wedding', status: 'pending' };

  test('approving leave asks Paid or Unpaid, and shows skipped dates afterwards', async () => {
    api.team.leave.list.mockResolvedValue([leaveRow]);
    api.team.leave.approve.mockResolvedValue({ skippedYmds: ['2026-10-26'], lockedSkippedYmds: ['2026-10-25'] });
    render(withSession(<ApprovalsPage />, MANAGER));
    await userEvent.click(await screen.findByRole('button', { name: 'Approve' }));
    expect(api.team.leave.approve).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Paid leave' }));
    await waitFor(() => expect(api.team.leave.approve).toHaveBeenCalledWith('l1', true));
    expect(await screen.findByText(/already marked.*2026-10-26/i)).toBeInTheDocument();
    expect(screen.getByText(/closed.*2026-10-25/i)).toBeInTheDocument();
  });

  test('Unpaid sends leavePaid false', async () => {
    api.team.leave.list.mockResolvedValue([leaveRow]);
    api.team.leave.approve.mockResolvedValue({});
    render(withSession(<ApprovalsPage />, MANAGER));
    await userEvent.click(await screen.findByRole('button', { name: 'Approve' }));
    await userEvent.click(screen.getByRole('button', { name: 'Unpaid leave' }));
    await waitFor(() => expect(api.team.leave.approve).toHaveBeenCalledWith('l1', false));
  });

  test("a 409 on locked dates shows the server's message", async () => {
    api.team.leave.list.mockResolvedValue([leaveRow]);
    api.team.leave.approve.mockRejectedValue({ response: { status: 409, data: { error: 'Some dates are already closed: 2026-10-25. Ask the owner to reopen them.', lockedYmds: ['2026-10-25'] } } });
    render(withSession(<ApprovalsPage />, MANAGER));
    await userEvent.click(await screen.findByRole('button', { name: 'Approve' }));
    await userEvent.click(screen.getByRole('button', { name: 'Paid leave' }));
    expect(await screen.findByText('Some dates are already closed: 2026-10-25. Ask the owner to reopen them.')).toBeInTheDocument();
  });

  test('advance approve then shows Waiting for owner', async () => {
    api.team.advance.list.mockResolvedValue([{ _id: 'v1', staffId: 'a', name: 'Anil', amount: 1500, reason: 'Rent', status: 'pending', stage: 'waiting_manager' }]);
    api.team.advance.approve.mockResolvedValue({ _id: 'v1', stage: 'waiting_owner' });
    render(withSession(<ApprovalsPage />, MANAGER));
    await userEvent.click(await screen.findByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(api.team.advance.approve).toHaveBeenCalledWith('v1'));
    expect(await screen.findByText('Waiting for owner')).toBeInTheDocument();
  });

  test("an 'approving' advance offers Retry, which re-calls approve", async () => {
    api.team.advance.list.mockResolvedValue([{ _id: 'v2', staffId: 'a', name: 'Anil', amount: 900, status: 'approved', stage: 'approving' }]);
    api.team.advance.approve.mockResolvedValue({ _id: 'v2', stage: 'waiting_owner' });
    render(withSession(<ApprovalsPage />, MANAGER));
    await userEvent.click(await screen.findByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(api.team.advance.approve).toHaveBeenCalledWith('v2'));
  });

  test("the manager's own request has no Approve or Reject", async () => {
    api.team.leave.list.mockResolvedValue([{ ...leaveRow, _id: 'l2', staffId: 'm1', name: 'Mira' }]);
    render(withSession(<ApprovalsPage />, MANAGER));
    await screen.findByText('Mira');
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Reject' })).toBeNull();
  });

  test('a supervisor sees the queue read-only', async () => {
    api.team.leave.list.mockResolvedValue([leaveRow]);
    render(withSession(<ApprovalsPage />, SUPERVISOR));
    await screen.findByText('Anil');
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Reject' })).toBeNull();
  });

  test('reject sends the note', async () => {
    api.team.leave.list.mockResolvedValue([leaveRow]);
    api.team.leave.reject.mockResolvedValue({});
    render(withSession(<ApprovalsPage />, MANAGER));
    await userEvent.click(await screen.findByRole('button', { name: 'Reject' }));
    await userEvent.type(screen.getByLabelText('Note'), 'Busy week');
    await userEvent.click(screen.getByRole('button', { name: 'Send rejection' }));
    await waitFor(() => expect(api.team.leave.reject).toHaveBeenCalledWith('l1', 'Busy week'));
  });
});

describe('TeamOpsPage', () => {
  const TASK = { _id: 't1', title: 'Clean fryer', status: 'open', proof: 'photo', assignee: { kind: 'role', role: 'kitchen' } };
  beforeEach(() => {
    api.team.ops.tasks.mockResolvedValue([TASK, { ...TASK, _id: 't2', title: 'Count gas', status: 'submitted', proof: 'none' }]);
    api.team.ops.staffNames.mockResolvedValue([]);
    api.team.ops.board.mockResolvedValue({ runs: [] });
  });
  const openJobs = async () => userEvent.click(await screen.findByRole('tab', { name: 'Jobs' }));

  test('lists the day\'s jobs without doing-the-job controls or a file input', async () => {
    const { container } = render(withSession(<TeamOpsPage />, MANAGER));
    await openJobs();
    expect(await screen.findByText('Clean fryer')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Mark done' })).toBeNull();
    expect(container.querySelector('input[type="file"]')).toBeNull();
  });

  test('a manager can send a submitted job back with a reason', async () => {
    api.team.ops.reviewTask.mockResolvedValue({});
    render(withSession(<TeamOpsPage />, MANAGER));
    await openJobs();
    await userEvent.type(await screen.findByLabelText('Reason'), 'Still greasy');
    await userEvent.click(screen.getByRole('button', { name: 'Send back' }));
    await waitFor(() => expect(api.team.ops.reviewTask).toHaveBeenCalledWith('t2', { action: 'flag', reason: 'Still greasy' }));
  });

  test('a supervisor can look but not review or assign', async () => {
    render(withSession(<TeamOpsPage />, SUPERVISOR));
    await openJobs();
    await screen.findByText('Count gas');
    expect(screen.queryByRole('button', { name: 'Accept' })).toBeNull();
    expect(api.team.ops.staffNames).not.toHaveBeenCalled();
  });
});

describe('Team Ops checklist board and Decisions tab', () => {
  beforeEach(() => { api.team.ops.staffNames.mockResolvedValue([]); api.team.ops.tasks.mockResolvedValue([]); });
  const iso = (hm) => `2026-10-23T${hm}:00+05:30`;
  const runs = [{
    processName: 'Daily', entries: [
      { taskId: 'a', label: 'Open till', category: 'opening', categoryLabel: 'Opening', dueBy: '10:00', status: 'done', doneByName: 'Asha', doneAt: iso('09:40') },
      { taskId: 'b', label: 'Wipe tables', category: 'opening', categoryLabel: 'Opening', dueBy: '10:00', status: 'done', doneByName: 'Ravi', doneAt: iso('10:20') },
      { taskId: 'c', label: 'Stock check', category: 'opening', categoryLabel: 'Opening', dueBy: '10:00', status: 'pending' },
      { taskId: 'd', label: 'Close till', category: 'closing', categoryLabel: 'Closing', dueBy: '23:00', status: 'pending' },
      { taskId: 'e', label: 'No deadline', category: 'misc', categoryLabel: 'Misc', dueBy: '', status: 'pending' },
    ],
  }];

  test('groupBoard: done / late / overdue / waiting, with an injected clock', () => {
    const [opening, closing, misc] = groupBoard(runs, new Date(iso('11:00')));
    expect(opening.done.map((e) => [e.label, e.late, e.doneHm])).toEqual([['Open till', false, '09:40'], ['Wipe tables', true, '10:20']]);
    expect(opening.overdue.map((e) => e.label)).toEqual(['Stock check']);
    expect(closing.waiting.map((e) => e.label)).toEqual(['Close till']);
    expect(misc.waiting).toHaveLength(1);
    // Before the deadline the same entry is merely waiting.
    expect(groupBoard(runs, new Date(iso('09:00')))[0].overdue).toHaveLength(0);
  });

  test('the board renders by section for a supervisor, with who and when', async () => {
    api.team.ops.board.mockResolvedValue({ runs });
    render(withSession(<TeamOpsPage now={new Date(iso('11:00'))} />, SUPERVISOR));
    const sec = await screen.findByRole('region', { name: 'Opening' });
    expect(within(sec).getByText('Stock check').closest('li')).toHaveTextContent('Overdue');
    expect(within(sec).getByText('Open till').closest('li')).toHaveTextContent('Asha at 09:40');
    expect(within(sec).getByText('Wipe tables').closest('li')).toHaveTextContent('late');
    expect(screen.getByText('Close till').closest('li')).toHaveTextContent('Waiting');
  });

  test('Decisions shows only for a manager when /me says opsIncentives', async () => {
    api.team.ops.board.mockResolvedValue({ runs: [] });
    const { unmount } = render(withSession(<TeamOpsPage />, MANAGER));
    await screen.findByRole('tab', { name: 'Jobs' });
    expect(screen.queryByRole('tab', { name: 'Decisions' })).toBeNull();
    unmount();
    const withInc = { sections: { hr: true, ops: true, opsIncentives: true } };
    const u2 = render(withSession(<TeamOpsPage />, { ...MANAGER, ...withInc }));
    expect(await screen.findByRole('tab', { name: 'Decisions' })).toBeInTheDocument();
    u2.unmount();
    render(withSession(<TeamOpsPage />, { ...SUPERVISOR, ...withInc }));
    await screen.findByRole('tab', { name: 'Jobs' });
    expect(screen.queryByRole('tab', { name: 'Decisions' })).toBeNull();
  });
});

describe('TeamPage landing', () => {
  test('with hr off and ops on, /team lands on Ops', async () => {
    api.team.ops.staffNames.mockResolvedValue([]); api.team.ops.tasks.mockResolvedValue([]);
    api.team.ops.board.mockResolvedValue({ runs: [] });
    render(withSession(<Routes><Route path="/staff-app/team/*" element={<TeamPage />} /></Routes>, { ...MANAGER, sections: { hr: false, ops: true } }, '/staff-app/team'));
    expect(await screen.findByRole('tab', { name: 'Checklist' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Today' })).toBeNull();
  });
});

describe('RegisterEdit payloads', () => {
  test('a leave row is sent with leaveType and leavePaid; a non-leave row is not', async () => {
    api.team.today.mockResolvedValue({ ymd: '2026-10-23', people: PEOPLE });
    api.team.register.getDay.mockResolvedValue({ entries: [{ staffId: 'a', status: 'present', inTime: '09:20', outTime: null }] });
    api.team.register.patchDay.mockResolvedValue({});
    render(withSession(<TeamTodayPage />, MANAGER));
    await userEvent.click(within((await screen.findByText('Anil')).closest('li')).getByRole('button', { name: /fix record/i }));
    expect(api.team.register.getDay).toHaveBeenCalledWith('2026-10-23');
    await userEvent.selectOptions(await screen.findByLabelText('Status'), 'leave');
    await userEvent.selectOptions(screen.getByLabelText('Leave type'), 'sick');
    await userEvent.click(screen.getByRole('button', { name: /save/i }));
    await waitFor(() => expect(api.team.register.patchDay).toHaveBeenCalledWith('2026-10-23', [
      { staffId: 'a', status: 'leave', inTime: '09:20', outTime: null, leaveType: 'sick', leavePaid: true },
    ]));
  });
});
