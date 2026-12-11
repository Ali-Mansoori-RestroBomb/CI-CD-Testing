import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const { occApi, state } = vi.hoisted(() => ({
  occApi: { editOccurrence: vi.fn(), payOccurrence: vi.fn(), unpayOccurrence: vi.fn(), skipOccurrence: vi.fn(), uploadReceipt: vi.fn() },
  state: { user: { id: 'U1', restaurantId: 'rest1', role: 'owner' }, restaurant: { flags: { utilityBills: true } } },
}));
vi.mock('../../../api/bills.js', () => ({ billsAttention: vi.fn(), billsApiFor: () => occApi }));
vi.mock('../../../store/authStore.js', () => ({ useAuthStore: (sel) => sel({ user: state.user }) }));
vi.mock('../../../context/RestaurantContext.jsx', () => ({ useRestaurant: () => state.restaurant }));

import * as billsApi from '../../../api/bills.js';
import BillsAttentionModal from '../BillsAttentionModal.jsx';

const today = '2026-10-23';
const row = (over = {}) => ({
  _id: 'O1', billId: 'B1', dueDate: '2026-10-24', amount: 3000, status: 'open', state: 'due_soon', billName: 'Electricity', kind: 'electricity', ...over,
});
const overdue = row({ _id: 'O2', billId: 'B2', dueDate: '2026-10-20', amount: 12000, state: 'overdue', billName: 'Shop rent', kind: 'rent' });

beforeEach(() => {
  vi.clearAllMocks();
  state.user = { id: 'U1', restaurantId: 'rest1', role: 'owner' };
  state.restaurant = { flags: { utilityBills: true } };
});

describe('BillsAttentionModal', () => {
  test('no rows renders nothing', async () => {
    billsApi.billsAttention.mockResolvedValue({ rows: [], todayYmd: today });
    render(<BillsAttentionModal />);
    await waitFor(() => expect(billsApi.billsAttention).toHaveBeenCalled());
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  test('lists overdue first, with due text and state', async () => {
    billsApi.billsAttention.mockResolvedValue({ rows: [row(), overdue], todayYmd: today });
    render(<BillsAttentionModal />);
    const dialog = await screen.findByRole('dialog', { name: 'Bills need attention' });
    const names = Array.from(dialog.querySelectorAll('[data-bill-row]')).map((n) => n.getAttribute('data-bill-row'));
    expect(names).toEqual(['Shop rent', 'Electricity']);
    expect(screen.getByText(/3 days overdue/)).toBeInTheDocument();
    expect(screen.getByText(/Due in 1 day/)).toBeInTheDocument();
  });

  test('Remind me later closes; a fresh mount shows it again', async () => {
    billsApi.billsAttention.mockResolvedValue({ rows: [row()], todayYmd: today });
    const { unmount } = render(<BillsAttentionModal />);
    await userEvent.click(await screen.findByRole('button', { name: 'Remind me later' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    unmount();
    render(<BillsAttentionModal />);
    expect(await screen.findByRole('dialog', { name: 'Bills need attention' })).toBeInTheDocument();
  });

  test('clicking outside the panel snoozes; shows the due date; dialog takes focus', async () => {
    billsApi.billsAttention.mockResolvedValue({ rows: [overdue], todayYmd: today });
    render(<BillsAttentionModal />);
    const dialog = await screen.findByRole('dialog');
    expect(screen.getByText(/20 Oct · 3 days overdue/)).toBeInTheDocument();
    expect(dialog.contains(document.activeElement)).toBe(true);
    await userEvent.click(dialog);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  test('marking one of two rows paid keeps the other', async () => {
    billsApi.billsAttention.mockResolvedValueOnce({ rows: [row(), overdue], todayYmd: today }).mockResolvedValue({ rows: [row()], todayYmd: today });
    occApi.payOccurrence.mockResolvedValue({});
    render(<BillsAttentionModal />);
    const li = (await screen.findByText('Shop rent')).closest('li');
    await userEvent.click(within(li).getByRole('button', { name: 'Mark paid' }));
    const sheet = await screen.findByRole('dialog', { name: 'Shop rent' });
    await userEvent.click(within(sheet).getByRole('button', { name: 'Mark paid' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Confirm payment' }));
    await waitFor(() => expect(screen.queryByText('Shop rent')).toBeNull());
    expect(screen.getByText('Electricity')).toBeInTheDocument();
  });

  test('Escape acts like Remind me later', async () => {
    billsApi.billsAttention.mockResolvedValue({ rows: [row()], todayYmd: today });
    render(<BillsAttentionModal />);
    await screen.findByRole('dialog');
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  test('flag off: no fetch', async () => {
    state.restaurant = { flags: { utilityBills: false } };
    render(<BillsAttentionModal />);
    expect(billsApi.billsAttention).not.toHaveBeenCalled();
  });

  test('role without access: no fetch; custom role with bills tick fetches', async () => {
    state.user = { id: 'U2', restaurantId: 'rest1', role: 'cashier' };
    const { unmount } = render(<BillsAttentionModal />);
    expect(billsApi.billsAttention).not.toHaveBeenCalled();
    unmount();
    billsApi.billsAttention.mockResolvedValue({ rows: [], todayYmd: today });
    state.user = { id: 'U3', restaurantId: 'rest1', role: 'custom', permissions: ['bills'] };
    render(<BillsAttentionModal />);
    await waitFor(() => expect(billsApi.billsAttention).toHaveBeenCalledWith('rest1'));
  });

  test('Mark paid opens the sheet; after paying the row goes and the modal closes when empty', async () => {
    billsApi.billsAttention.mockResolvedValueOnce({ rows: [row()], todayYmd: today }).mockResolvedValue({ rows: [], todayYmd: today });
    occApi.payOccurrence.mockResolvedValue({});
    render(<BillsAttentionModal />);
    await userEvent.click(await screen.findByRole('button', { name: 'Mark paid' }));
    // the sheet's own dialog is labelled with the bill name
    const sheet = await screen.findByRole('dialog', { name: 'Electricity' });
    await userEvent.click(within(sheet).getByRole('button', { name: 'Mark paid' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Confirm payment' }));
    await waitFor(() => expect(occApi.payOccurrence).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});
