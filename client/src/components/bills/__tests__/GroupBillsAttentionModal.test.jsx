import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const { api, occApi } = vi.hoisted(() => ({
  api: { getGroupBillsAttention: vi.fn() },
  occApi: { editOccurrence: vi.fn(), payOccurrence: vi.fn(), unpayOccurrence: vi.fn(), skipOccurrence: vi.fn() },
}));
vi.mock('../../../api/group.js', () => ({ ...api, groupBillsApiFor: () => occApi }));
// AttentionDialog lives beside the outlet modal, which imports these.
vi.mock('../../../api/bills.js', () => ({ billsAttention: vi.fn(), billsApiFor: vi.fn() }));
vi.mock('../../../store/authStore.js', () => ({ useAuthStore: () => ({}) }));
vi.mock('../../../context/RestaurantContext.jsx', () => ({ useRestaurant: () => ({}) }));

import GroupBillsAttentionModal from '../GroupBillsAttentionModal.jsx';

const row = (over = {}) => ({
  _id: 'O1', restaurantId: 'r1', branchName: 'Andheri', access: 'full', todayYmd: '2026-10-23', dueDate: '2026-10-24', amount: 3000,
  state: 'due_soon', billName: 'Electricity', kind: 'electricity', ...over,
});
const overdue = row({ _id: 'O2', restaurantId: 'r2', branchName: 'Bandra', dueDate: '2026-10-20', state: 'overdue', billName: 'Shop rent', kind: 'rent' });

beforeEach(() => {
  vi.clearAllMocks();
  api.getGroupBillsAttention.mockResolvedValue({ rows: [row(), overdue] });
  occApi.payOccurrence.mockResolvedValue({});
});

describe('GroupBillsAttentionModal', () => {
  test('lists rows overdue first, each with its branch name and due text', async () => {
    render(<GroupBillsAttentionModal enabled canPay />);
    const dialog = await screen.findByRole('dialog', { name: 'Bills need attention' });
    const names = Array.from(dialog.querySelectorAll('[data-bill-row]')).map((n) => n.getAttribute('data-bill-row'));
    expect(names).toEqual(['Shop rent', 'Electricity']);
    expect(within(dialog).getByText('Bandra')).toBeInTheDocument();
    expect(within(dialog).getByText('Andheri')).toBeInTheDocument();
    expect(screen.getByText(/20 Oct · 3 days overdue/)).toBeInTheDocument();
  });

  test('not enabled: no fetch', () => {
    render(<GroupBillsAttentionModal enabled={false} />);
    expect(api.getGroupBillsAttention).not.toHaveBeenCalled();
  });

  test('snooze closes it, and it comes back on a fresh mount', async () => {
    const { unmount } = render(<GroupBillsAttentionModal enabled canPay />);
    await userEvent.click(await screen.findByRole('button', { name: 'Remind me later' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    unmount();
    render(<GroupBillsAttentionModal enabled canPay />);
    expect(await screen.findByRole('dialog', { name: 'Bills need attention' })).toBeInTheDocument();
  });

  test('view-only member gets no Mark paid button', async () => {
    render(<GroupBillsAttentionModal enabled canPay={false} />);
    await screen.findByRole('dialog');
    expect(screen.queryByRole('button', { name: 'Mark paid' })).toBeNull();
  });

  test('a view-only branch row gets no Mark paid, even for a member who can pay', async () => {
    api.getGroupBillsAttention.mockResolvedValue({ rows: [row(), { ...overdue, access: 'view' }] });
    render(<GroupBillsAttentionModal enabled canPay canManage />);
    await screen.findByRole('dialog', { name: 'Bills need attention' });
    const viewLi = screen.getByText('Shop rent').closest('li');
    const fullLi = screen.getByText('Electricity').closest('li');
    expect(within(viewLi).queryByRole('button', { name: 'Mark paid' })).toBeNull();
    expect(within(fullLi).getByRole('button', { name: 'Mark paid' })).toBeInTheDocument();
  });

  test('paying defaults paid-on to that row\'s branch date and has no Cash', async () => {
    render(<GroupBillsAttentionModal enabled canPay />);
    const li = (await screen.findByText('Shop rent')).closest('li');
    await userEvent.click(within(li).getByRole('button', { name: 'Mark paid' }));
    const sheet = await screen.findByRole('dialog', { name: 'Shop rent' });
    await userEvent.click(within(sheet).getByRole('button', { name: 'Mark paid' }));
    expect(screen.queryByRole('button', { name: 'Cash' })).toBeNull();
    expect(screen.getByLabelText('Paid on')).toHaveValue('2026-10-23');
    await userEvent.click(screen.getByRole('button', { name: 'Confirm payment' }));
    await waitFor(() => expect(occApi.payOccurrence).toHaveBeenCalledWith('O2', expect.objectContaining({ paidOn: '2026-10-23' })));
  });
});
