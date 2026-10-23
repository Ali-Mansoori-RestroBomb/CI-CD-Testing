import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const { api, occApi, push } = vi.hoisted(() => ({
  api: {
    getGroupMe: vi.fn(), listGroupBills: vi.fn(), createGroupBillTemplate: vi.fn(), updateGroupBillTemplate: vi.fn(),
    archiveGroupBillTemplate: vi.fn(), subscribeGroupPush: vi.fn(),
  },
  occApi: { editOccurrence: vi.fn(), payOccurrence: vi.fn(), unpayOccurrence: vi.fn(), skipOccurrence: vi.fn() },
  push: { createPushSubscriptionJson: vi.fn(), isPushSupported: vi.fn() },
}));
vi.mock('../../../api/group.js', () => ({ ...api, groupBillsApiFor: () => occApi }));
vi.mock('../../../utils/ownerPush.js', () => push);
// GroupLayout is imported for navMemberFrom only; keep its heavy deps out.
vi.mock('../../../store/authStore.js', () => ({ useAuthStore: Object.assign(() => ({}), { getState: () => ({}) }) }));

import GroupBills from '../GroupBills.jsx';

const today = '2026-10-23';
const occ = (over = {}) => ({
  _id: 'O1', billId: 'B1', restaurantId: 'r1', branchName: 'Andheri', periodKey: '2026-10', dueDate: today, amount: 9000,
  status: 'open', state: 'due_soon', billName: 'Electricity', kind: 'electricity', ...over,
});
const branches = [
  { restaurantId: 'r1', name: 'Andheri', access: 'full', todayYmd: today },
  { restaurantId: 'r2', name: 'Bandra', access: 'full', todayYmd: today },
];
const bill = { _id: 'B1', restaurantId: 'r1', branchName: 'Andheri', name: 'Electricity', kind: 'electricity', cycle: 'monthly', dueDay: 23 };
const owner = { tier: 'owner', group: { name: 'Chai Co' } };
const member = (permissions) => ({ tier: 'executive', group: { name: 'Chai Co' }, member: { permissions } });

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  push.isPushSupported.mockReturnValue(false);
  api.getGroupMe.mockResolvedValue(owner);
  api.listGroupBills.mockImplementation(async (p) => ({
    occurrences: [occ(), occ({ _id: 'O2', restaurantId: 'r2', branchName: 'Bandra', billName: 'Rent', kind: 'rent' })]
      .filter((o) => !p.rid || o.restaurantId === p.rid),
    bills: [bill],
    branches: branches.filter((b) => !p.rid || b.restaurantId === p.rid),
  }));
  occApi.payOccurrence.mockResolvedValue({});
});

describe('GroupBills', () => {
  test('shows branch names on rows and the branch filter narrows them', async () => {
    render(<GroupBills />);
    expect(await screen.findByRole('button', { name: /Bandra/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Andheri/ })).toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText('Branch'), 'r2');
    await waitFor(() => expect(api.listGroupBills).toHaveBeenLastCalledWith(expect.objectContaining({ rid: 'r2' })));
    await waitFor(() => expect(screen.queryByRole('button', { name: /Andheri/ })).toBeNull());
    expect(screen.getByRole('button', { name: /Bandra/ })).toBeInTheDocument();
  });

  test('chain sheet has no Cash option, defaults paid-on to the branch today, and pays against that branch', async () => {
    render(<GroupBills />);
    await userEvent.click((await screen.findAllByText('Electricity', { selector: 'p' }))[0]);
    const sheet = await screen.findByRole('dialog', { name: 'Electricity' });
    await userEvent.click(within(sheet).getByRole('button', { name: 'Mark paid' }));
    expect(screen.queryByRole('button', { name: 'Cash' })).toBeNull();
    expect(screen.getByRole('button', { name: 'UPI' })).toBeInTheDocument();
    expect(screen.getByLabelText('Paid on')).toHaveValue(today);
    await userEvent.click(screen.getByRole('button', { name: 'Confirm payment' }));
    await waitFor(() => expect(occApi.payOccurrence).toHaveBeenCalledWith('O1', expect.objectContaining({ paidOn: today, mode: 'upi' })));
  });

  test('a member with only bills:view sees neither Add bill, Mark paid nor Skip', async () => {
    api.getGroupMe.mockResolvedValue(member(['bills:view']));
    render(<GroupBills />);
    await userEvent.click((await screen.findAllByText('Electricity', { selector: 'p' }))[0]);
    const sheet = await screen.findByRole('dialog', { name: 'Electricity' });
    expect(within(sheet).queryByRole('button', { name: 'Mark paid' })).toBeNull();
    expect(within(sheet).queryByRole('button', { name: 'Skip' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add bill' })).toBeNull();
  });

  test('a member with bills:pay can pay but not Add bill or Skip', async () => {
    api.getGroupMe.mockResolvedValue(member(['bills:pay']));
    render(<GroupBills />);
    await userEvent.click((await screen.findAllByText('Electricity', { selector: 'p' }))[0]);
    const sheet = await screen.findByRole('dialog', { name: 'Electricity' });
    expect(within(sheet).getByRole('button', { name: 'Mark paid' })).toBeInTheDocument();
    expect(within(sheet).queryByRole('button', { name: 'Skip' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add bill' })).toBeNull();
  });

  test('chain owner sees Add bill; bare bills member sees it too', async () => {
    const { unmount } = render(<GroupBills />);
    expect(await screen.findByRole('button', { name: 'Add bill' })).toBeInTheDocument();
    unmount();
    api.getGroupMe.mockResolvedValue(member(['bills']));
    render(<GroupBills />);
    expect(await screen.findByRole('button', { name: 'Add bill' })).toBeInTheDocument();
  });

  test('still-unpaid bills from earlier months are listed with their branch and open the sheet', async () => {
    api.listGroupBills.mockImplementation(async () => ({
      occurrences: [], bills: [], branches,
      earlierOpen: [occ({ _id: 'O7', periodKey: '2026-08', dueDate: '2026-08-05', state: 'overdue', billName: 'Water', kind: 'water' })],
    }));
    render(<GroupBills />);
    const section = await screen.findByRole('region', { name: 'Still unpaid from earlier months' });
    expect(within(section).getByText(/Andheri/)).toBeInTheDocument();
    await userEvent.click(within(section).getByRole('button', { name: /Water/ }));
    const sheet = await screen.findByRole('dialog', { name: 'Water' });
    await userEvent.click(within(sheet).getByRole('button', { name: 'Mark paid' }));
    expect(screen.getByLabelText('Paid on')).toHaveValue(today);
  });

  test('phone alerts: subscribes, stores the device flag, then hides', async () => {
    push.isPushSupported.mockReturnValue(true);
    push.createPushSubscriptionJson.mockResolvedValue({ ok: true, subscription: { endpoint: 'e' } });
    api.subscribeGroupPush.mockResolvedValue({ ok: true });
    render(<GroupBills />);
    await userEvent.click(await screen.findByRole('button', { name: 'Turn on phone alerts' }));
    await waitFor(() => expect(api.subscribeGroupPush).toHaveBeenCalledWith({ endpoint: 'e' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Turn on phone alerts' })).toBeNull());
    expect(localStorage.getItem('rb-group-push-ok')).toBe('1');
  });

  test('phone alerts hidden when already subscribed on this device', async () => {
    push.isPushSupported.mockReturnValue(true);
    localStorage.setItem('rb-group-push-ok', '1');
    render(<GroupBills />);
    await screen.findAllByText('Electricity', { selector: 'p' });
    expect(screen.queryByRole('button', { name: 'Turn on phone alerts' })).toBeNull();
  });
});
