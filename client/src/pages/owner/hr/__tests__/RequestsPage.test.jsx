import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('../../../../api/hr.js', () => ({
  listLeaveRequests: vi.fn(),
  approveLeaveRequest: vi.fn(),
  rejectLeaveRequest: vi.fn(),
  listAdvanceRequests: vi.fn(),
  approveAdvanceRequest: vi.fn(),
  rejectAdvanceRequest: vi.fn(),
}));

const { getMockUser, setMockUser } = vi.hoisted(() => {
  let user = { id: 'OWNER1', restaurantId: 'rest1', role: 'owner' };
  return { getMockUser: () => user, setMockUser: (u) => { user = u; } };
});
vi.mock('../../../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ user: getMockUser() }),
}));

import * as hrApi from '../../../../api/hr.js';
import RequestsPage from '../RequestsPage.jsx';

const leave = (over = {}) => ({ _id: 'L1', staffId: 'S1', name: 'Ramesh', fromYmd: '2026-11-02', toYmd: '2026-11-03', leaveType: 'casual', reason: 'Wedding', status: 'pending', ...over });
const advance = (over = {}) => ({ _id: 'A1', staffId: 'S2', name: 'Sunita', amount: 3000, reason: 'Rent', stage: 'waiting_manager', ...over });

beforeEach(() => {
  vi.resetAllMocks();
  setMockUser({ id: 'OWNER1', restaurantId: 'rest1', role: 'owner' });
  hrApi.listLeaveRequests.mockResolvedValue([leave()]);
  hrApi.listAdvanceRequests.mockResolvedValue([advance()]);
});

const card = (name) => screen.getByText(name).closest('li');

describe('RequestsPage', () => {
  test('loads the pending queues for the signed-in outlet', async () => {
    render(<RequestsPage />);
    expect(await screen.findByText('Ramesh')).toBeInTheDocument();
    expect(screen.getByText('Sunita')).toBeInTheDocument();
    expect(hrApi.listLeaveRequests).toHaveBeenCalledWith('rest1', 'pending');
    expect(hrApi.listAdvanceRequests).toHaveBeenCalledWith('rest1', 'pending');
  });

  test('approving leave asks paid or unpaid, sends the choice, and shows skipped dates', async () => {
    hrApi.approveLeaveRequest.mockResolvedValue({ skippedYmds: ['2026-11-03'], lockedSkippedYmds: [] });
    render(<RequestsPage />);
    await screen.findByText('Ramesh');
    await userEvent.click(within(card('Ramesh')).getByRole('button', { name: 'Approve' }));
    await userEvent.click(screen.getByRole('button', { name: 'Unpaid leave' }));
    await waitFor(() => expect(hrApi.approveLeaveRequest).toHaveBeenCalledWith('rest1', 'L1', false));
    expect(await screen.findByText(/Already marked, left as they were: 2026-11-03/)).toBeInTheDocument();
    expect(within(card('Ramesh')).getByText('Approved')).toBeInTheDocument();
    expect(within(card('Ramesh')).queryByRole('button', { name: 'Approve' })).toBeNull();
  });

  test('rejecting leave sends the note', async () => {
    hrApi.rejectLeaveRequest.mockResolvedValue({});
    render(<RequestsPage />);
    await screen.findByText('Ramesh');
    await userEvent.click(within(card('Ramesh')).getByRole('button', { name: 'Reject' }));
    await userEvent.type(screen.getByLabelText('Note'), ' Busy week ');
    await userEvent.click(screen.getByRole('button', { name: 'Send rejection' }));
    await waitFor(() => expect(hrApi.rejectLeaveRequest).toHaveBeenCalledWith('rest1', 'L1', 'Busy week'));
    expect(within(card('Ramesh')).getByText('Rejected')).toBeInTheDocument();
  });

  test('a server refusal is shown on the card and the buttons stay', async () => {
    hrApi.approveLeaveRequest.mockRejectedValue({ response: { data: { error: 'Register closed for those dates' } } });
    render(<RequestsPage />);
    await screen.findByText('Ramesh');
    await userEvent.click(within(card('Ramesh')).getByRole('button', { name: 'Approve' }));
    await userEvent.click(screen.getByRole('button', { name: 'Paid leave' }));
    expect(await screen.findByText('Register closed for those dates')).toBeInTheDocument();
  });

  test('approving an advance moves it to the stage the server reports', async () => {
    hrApi.approveAdvanceRequest.mockResolvedValue({ stage: 'approved' });
    render(<RequestsPage />);
    await screen.findByText('Sunita');
    await userEvent.click(within(card('Sunita')).getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(hrApi.approveAdvanceRequest).toHaveBeenCalledWith('rest1', 'A1'));
    expect(within(card('Sunita')).getByText('Approved')).toBeInTheDocument();
  });

  test('an advance stuck in approving offers Retry, which is the same approve call', async () => {
    hrApi.listAdvanceRequests.mockResolvedValue([advance({ stage: 'approving' })]);
    hrApi.approveAdvanceRequest.mockResolvedValue({ stage: 'waiting_owner' });
    render(<RequestsPage />);
    await screen.findByText('Sunita');
    expect(within(card('Sunita')).queryByRole('button', { name: 'Approve' })).toBeNull();
    await userEvent.click(within(card('Sunita')).getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(hrApi.approveAdvanceRequest).toHaveBeenCalledWith('rest1', 'A1'));
    expect(within(card('Sunita')).getByText('Waiting for owner')).toBeInTheDocument();
  });

  test('a manager sees no buttons on their own request, but does on others', async () => {
    setMockUser({ id: 'S1', restaurantId: 'rest1', role: 'manager' });
    hrApi.listLeaveRequests.mockResolvedValue([leave({ staffId: 'S1' }), leave({ _id: 'L2', staffId: 'S9', name: 'Other' })]);
    hrApi.listAdvanceRequests.mockResolvedValue([advance({ staffId: 'S1', name: 'Me' })]);
    render(<RequestsPage />);
    await screen.findByText('Me');
    expect(within(card('Me')).queryByRole('button')).toBeNull();
    expect(within(card('Me')).getByText(/Someone else has to decide/)).toBeInTheDocument();
    expect(within(card('Ramesh')).queryByRole('button')).toBeNull();
    expect(within(card('Other')).getByRole('button', { name: 'Approve' })).toBeInTheDocument();
  });

  test('a load failure shows the error', async () => {
    hrApi.listLeaveRequests.mockRejectedValue({ response: { data: { error: 'Not found' } } });
    render(<RequestsPage />);
    expect(await screen.findByText('Not found')).toBeInTheDocument();
  });

  test('empty queues say so', async () => {
    hrApi.listLeaveRequests.mockResolvedValue([]);
    hrApi.listAdvanceRequests.mockResolvedValue([]);
    render(<RequestsPage />);
    expect(await screen.findByText('No leave requests waiting')).toBeInTheDocument();
    expect(screen.getByText('No advance requests waiting')).toBeInTheDocument();
  });
});
