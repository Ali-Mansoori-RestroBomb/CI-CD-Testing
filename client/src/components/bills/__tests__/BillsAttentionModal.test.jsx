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
  sessionStorage.clear();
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

  test('Remind me later closes and snoozes for this tab', async () => {
    billsApi.billsAttention.mockResolvedValue({ rows: [row()], todayYmd: today });
    render(<BillsAttentionModal />);
    await userEvent.click(await screen.findByRole('button', { name: 'Remind me later' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(sessionStorage.getItem('rb-bills-popup-snoozed')).toBeTruthy();
  });

  test('Escape acts like Remind me later', async () => {
    billsApi.billsAttention.mockResolvedValue({ rows: [row()], todayYmd: today });
    render(<BillsAttentionModal />);
    await screen.findByRole('dialog');
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  test('snoozed tab does not fetch', async () => {
    sessionStorage.setItem('rb-bills-popup-snoozed', '1');
    render(<BillsAttentionModal />);
    expect(billsApi.billsAttention).not.toHaveBeenCalled();
  });

  test('still works when sessionStorage throws', async () => {
    billsApi.billsAttention.mockResolvedValue({ rows: [row()], todayYmd: today });
    const g = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('denied'); });
    const s = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('denied'); });
    render(<BillsAttentionModal />);
    await userEvent.click(await screen.findByRole('button', { name: 'Remind me later' }));
    expect(screen.queryByRole('dialog', { name: 'Bills need attention' })).toBeNull();
    g.mockRestore(); s.mockRestore();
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
