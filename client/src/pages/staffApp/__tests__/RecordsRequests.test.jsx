import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { withSession, ME } from './helpers.jsx';

const { api } = vi.hoisted(() => ({
  api: {
    attendance: vi.fn(), money: vi.fn(), payslips: vi.fn(), opsScore: vi.fn(),
    leave: { list: vi.fn(), apply: vi.fn(), cancel: vi.fn() },
    advance: { list: vi.fn(), ask: vi.fn(), cancel: vi.fn() },
  },
}));
vi.mock('../../../api/staffApp.js', async (orig) => ({ ...(await orig()), staffApp: api }));

import RecordsPage from '../RecordsPage.jsx';
import RequestsPage from '../RequestsPage.jsx';

beforeEach(() => {
  vi.resetAllMocks();
  api.attendance.mockResolvedValue({ days: [{ ymd: '2026-10-22', status: 'present', inTime: '09:02', outTime: '18:00', timing: { lateMinutes: 2, onTimeIn: true } }] });
  api.money.mockResolvedValue({
    advanceBalance: 500,
    rows: [
      { kind: 'advance', amount: 1000, date: '2026-10-01T00:00:00Z', status: 'approved', reason: 'Rent', opsCaseId: null },
      { kind: 'penalty', amount: 200, date: '2026-10-10T00:00:00Z', status: 'approved', reason: 'Opening checklist missed 3 days', opsCaseId: 'c1' },
    ],
  });
  api.payslips.mockResolvedValue({ runs: [{ runId: 'run1', year: 2026, month: 9, status: 'paid', netPay: 18000 }] });
  api.opsScore.mockResolvedValue({ done: 20, late: 2, missed: 1, sentBack: 0, rate: 96 });
  api.leave.list.mockResolvedValue([]);
  api.advance.list.mockResolvedValue([]);
});

describe('RecordsPage', () => {
  test('the money list shows a penalty with its Ops reason', async () => {
    render(withSession(<RecordsPage />));
    await userEvent.click(await screen.findByRole('button', { name: 'Money' }));
    expect(await screen.findByText('Opening checklist missed 3 days')).toBeInTheDocument();
    expect(screen.getByText(/penalty/i)).toBeInTheDocument();
    expect(screen.getByText('Rent')).toBeInTheDocument();
  });

  test('attendance lists the month', async () => {
    render(withSession(<RecordsPage />));
    expect(await screen.findByText(/09:02/)).toBeInTheDocument();
  });

  test('hr off shows the not-switched-on message', async () => {
    render(withSession(<RecordsPage />, { ...ME, sections: { hr: false, ops: false } }));
    expect(await screen.findByText('Not switched on for your outlet')).toBeInTheDocument();
  });
});

describe('RequestsPage', () => {
  async function openLeave() {
    render(withSession(<RequestsPage />));
    await userEvent.click(await screen.findByRole('button', { name: /ask for leave/i }));
  }
  const setDates = async (from, to) => {
    const f = screen.getByLabelText('From'); const t = screen.getByLabelText('To');
    await userEvent.clear(f); await userEvent.type(f, from);
    await userEvent.clear(t); await userEvent.type(t, to);
  };

  test('leave refuses a range that ends before it starts', async () => {
    await openLeave();
    await setDates('2026-10-25', '2026-10-24');
    await userEvent.click(screen.getByRole('button', { name: /send request/i }));
    expect(await screen.findByText('The last day cannot be before the first day')).toBeInTheDocument();
    expect(api.leave.apply).not.toHaveBeenCalled();
  });

  test('leave sends a valid range', async () => {
    api.leave.apply.mockResolvedValue({ _id: 'l1' });
    await openLeave();
    await setDates('2026-10-24', '2026-10-25');
    await userEvent.type(screen.getByLabelText('Reason'), 'Wedding');
    await userEvent.click(screen.getByRole('button', { name: /send request/i }));
    await waitFor(() => expect(api.leave.apply).toHaveBeenCalledWith(expect.objectContaining({ fromYmd: '2026-10-24', toYmd: '2026-10-25', leaveType: 'casual', reason: 'Wedding' })));
  });

  test('advance needs an amount above zero', async () => {
    render(withSession(<RequestsPage />));
    await userEvent.click(await screen.findByRole('button', { name: /ask for advance/i }));
    await userEvent.type(screen.getByLabelText('Amount'), '0');
    await userEvent.click(screen.getByRole('button', { name: /send request/i }));
    expect(await screen.findByText('Enter an amount above zero')).toBeInTheDocument();
    expect(api.advance.ask).not.toHaveBeenCalled();
  });

  test('advance sends a positive amount', async () => {
    api.advance.ask.mockResolvedValue({ _id: 'a1' });
    render(withSession(<RequestsPage />));
    await userEvent.click(await screen.findByRole('button', { name: /ask for advance/i }));
    await userEvent.type(screen.getByLabelText('Amount'), '1500');
    await userEvent.click(screen.getByRole('button', { name: /send request/i }));
    await waitFor(() => expect(api.advance.ask).toHaveBeenCalledWith({ amount: 1500, reason: '' }));
  });
});
