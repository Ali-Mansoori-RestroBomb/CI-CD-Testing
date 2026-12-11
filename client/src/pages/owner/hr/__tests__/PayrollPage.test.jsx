import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../../../../api/payroll.js', () => ({
  getRules: vi.fn(),
  saveRules: vi.fn(),
  listRuns: vi.fn(),
  computeRun: vi.fn(),
  getRun: vi.fn(),
  deleteRun: vi.fn(),
  approveRun: vi.fn(),
  payRun: vi.fn(),
  downloadPayslip: vi.fn(),
  downloadPayoutSheet: vi.fn(),
}));

const { getMockUser, setMockUser } = vi.hoisted(() => {
  let user = { restaurantId: 'rest1', role: 'owner' };
  return { getMockUser: () => user, setMockUser: (u) => { user = u; } };
});
vi.mock('../../../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ user: getMockUser() }),
}));

import * as api from '../../../../api/payroll.js';
import PayrollPage from '../PayrollPage.jsx';

const renderPage = () => render(<MemoryRouter><PayrollPage /></MemoryRouter>);

const RULES = {
  lateGraceMinutes: 10, latesPerDayCut: 3, absenceDeduction: 'full_day', halfDayThresholdHours: 4,
  overtimeMultiplier: 1.5, paidLeavePerYear: 12, leaveResetOn: 'financial_year',
  monthlyDaysBasis: 'calendar', advanceRecoveryMode: 'full', advanceRecoveryMaxPercent: 50,
};

const line = (over = {}) => ({
  staffId: 'S1', name: 'Ramesh', designation: 'Cook', wageBasis: 'monthly', wageAmount: 30000,
  dayCounts: { present: 26, halfDay: 0, weekOff: 4, paidLeave: 0, unpaidLeave: 0, absent: 0, lateDays: 6 },
  hoursWorked: 0, shiftCount: 0,
  earnings: { base: 30000, overtime: 0, incentives: 500 },
  // Two deductions, not one, and with DIFFERENT amounts on purpose: a
  // single ₹2,000 deduction makes the itemised amount, this line's own
  // deductions total and (on a 1-person run) the run's grand total all the
  // same string, which is indistinguishable to a substring text query. Two
  // amounts that don't collide let the row total, the footer total and an
  // itemised line each be asserted on without `within(...)` scoping.
  deductions: [
    { ruleKey: 'late_to_absence', label: '6 lates → 2 days', basis: { lates: 6, per: 3 }, days: 2, amount: 2000 },
    { ruleKey: 'absence_deduction', label: 'Absence — 1 day', basis: { days: 1 }, days: 1, amount: 500 },
  ],
  grossBeforeRecovery: 28500, advanceRecovered: 1000, overRecoveryReturned: 0, netPay: 27500,
  adjustmentIds: [], payable: true, blockers: [],
  ...over,
});

const run = (over = {}) => ({
  _id: 'R1', period: { year: 2026, month: 9 }, status: 'draft', rulesSnapshot: RULES,
  lines: [line()],
  totals: { gross: 30500, deductions: 2500, incentives: 500, advanceRecovered: 1000, netPay: 27500, headcount: 1 },
  blockers: [],
  approval: { status: 'pending', byName: '', at: null, ledgerApplied: false },
  paidAt: null, paymentMode: null, expenseId: null,
  ...over,
});

// resetAllMocks, not clearAllMocks: `clear` leaves an unconsumed
// mockResolvedValueOnce queued, which leaks into the next test and makes
// failures order-dependent.
beforeEach(() => {
  vi.resetAllMocks();
  setMockUser({ restaurantId: 'rest1', role: 'owner' });
  api.getRules.mockResolvedValue({ rules: RULES });
  api.listRuns.mockResolvedValue({ runs: [{ ...run(), lines: undefined, label: 'September 2026' }] });
  api.getRun.mockResolvedValue({ run: run(), label: 'September 2026' });
});

describe('PayrollPage', () => {
  test('shows the month, the people and their net pay', async () => {
    renderPage();
    expect(await screen.findByText('Ramesh')).toBeInTheDocument();
    expect(screen.getByText(/September 2026/)).toBeInTheDocument();
    expect(screen.getByText(/27,500/)).toBeInTheDocument();
  });

  // Fix wave C4 (finding M4): payslip.service.js pins two decimals on every
  // figure; the screen must agree, or the same run reads differently on
  // screen and on the document handed to the person.
  test('money always shows two decimal places, matching the payslip', async () => {
    renderPage();
    await screen.findByText('Ramesh');
    expect(screen.getByText('₹27,500.00')).toBeInTheDocument();
  });

  test('a row expands to the deduction lines, by rule and count', async () => {
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: /Ramesh/ }));
    expect(await screen.findByText('6 lates → 2 days')).toBeInTheDocument();
    expect(screen.getByText(/2,000/)).toBeInTheDocument();
  });

  test('computing a month calls the server and re-reads the run', async () => {
    api.computeRun.mockResolvedValue({ run: run(), label: 'September 2026' });
    renderPage();
    await screen.findByText('Ramesh');
    await userEvent.click(screen.getByRole('button', { name: /recompute|compute/i }));
    await waitFor(() => expect(api.computeRun).toHaveBeenCalledWith('rest1', 2026, 9));
  });

  test('blockers are listed and Approve is disabled while any remain', async () => {
    api.getRun.mockResolvedValue({
      run: run({
        blockers: [{ date: '2026-09-12T00:00:00.000Z', staffId: 'S1', reason: 'incomplete_attendance' }],
        lines: [line({ payable: false, blockers: [{ date: '2026-09-12T00:00:00.000Z', reason: 'incomplete_attendance' }] })],
      }),
      label: 'September 2026',
    });
    renderPage();
    expect(await screen.findByText(/2026-09-12/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /approve/i })).toBeDisabled();
  });

  // The spec is explicit: the draft's figure is a PREVIEW, and the confirmation
  // must name the figure it is about to commit.
  test('Approve confirms with the total before it commits anything', async () => {
    api.approveRun.mockResolvedValue({ run: run({ status: 'approved' }), label: 'September 2026' });
    renderPage();
    await screen.findByText('Ramesh');
    await userEvent.click(screen.getByRole('button', { name: /approve/i }));
    expect(await screen.findByText(/27,500/)).toBeInTheDocument();
    expect(api.approveRun).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: /^confirm/i }));
    await waitFor(() => expect(api.approveRun).toHaveBeenCalledWith('rest1', 'R1'));
  });

  test('the table says the figures are a preview until the run is approved', async () => {
    renderPage();
    expect(await screen.findByText(/preview/i)).toBeInTheDocument();
  });

  test('an approved run offers Pay, a payout sheet and payslips — not Approve', async () => {
    api.getRun.mockResolvedValue({
      run: run({ status: 'approved', approval: { status: 'approved', byName: 'Owner', at: '2026-10-01T00:00:00.000Z', ledgerApplied: true } }),
      label: 'September 2026',
    });
    renderPage();
    await screen.findByText('Ramesh');
    expect(screen.queryByRole('button', { name: /approve/i })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^mark paid$/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /payout sheet/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /payslip/i })).toBeInTheDocument();
  });

  test('Pay asks for a payment mode and names the total', async () => {
    api.getRun.mockResolvedValue({
      run: run({ status: 'approved', approval: { status: 'approved', byName: 'Owner', at: '2026-10-01T00:00:00.000Z', ledgerApplied: true } }),
      label: 'September 2026',
    });
    api.payRun.mockResolvedValue({ run: run({ status: 'paid' }), label: 'September 2026' });
    renderPage();
    await screen.findByText('Ramesh');
    await userEvent.click(screen.getByRole('button', { name: /^mark paid$/i }));
    expect(await screen.findByText(/27,500/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /^confirm/i }));
    await waitFor(() => expect(api.payRun).toHaveBeenCalledWith('rest1', 'R1', expect.any(String)));
  });

  test('a paid run is read-only', async () => {
    api.getRun.mockResolvedValue({
      run: run({ status: 'paid', paidAt: '2026-10-01T00:00:00.000Z', paymentMode: 'bank', expenseId: 'E1' }),
      label: 'September 2026',
    });
    renderPage();
    await screen.findByText('Ramesh');
    expect(screen.queryByRole('button', { name: /approve/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /mark paid/i })).not.toBeInTheDocument();
    expect(screen.getByText(/paid/i)).toBeInTheDocument();
  });

  test('a payslip download names the person and the month', async () => {
    api.getRun.mockResolvedValue({
      run: run({ status: 'approved', approval: { status: 'approved', byName: 'Owner', at: 'x', ledgerApplied: true } }),
      label: 'September 2026',
    });
    renderPage();
    await screen.findByText('Ramesh');
    await userEvent.click(screen.getByRole('button', { name: /payslip/i }));
    await waitFor(() => expect(api.downloadPayslip).toHaveBeenCalledWith(
      'rest1', 'R1', 'S1', expect.stringMatching(/ramesh.*2026-09\.pdf/i),
    ));
  });

  // Fix wave C3 (finding M3): the rule's own documented meaning is that 0
  // disables the lates-per-day cut (payrollRules.service.js's
  // computeDeductions: `rules.latesPerDayCut > 0 && ...`), but the field
  // refused 0 at the input level.
  test('lates per day cut can be set to 0 — the rule is documented to disable it', async () => {
    renderPage();
    await screen.findByText('Ramesh');
    await userEvent.click(screen.getByRole('button', { name: /rules/i }));
    const field = await screen.findByLabelText(/lates per day cut/i);
    expect(field).toHaveAttribute('min', '0');
  });

  test('the rules panel saves the knobs', async () => {
    api.saveRules.mockResolvedValue({ rules: { ...RULES, latesPerDayCut: 4 } });
    renderPage();
    await screen.findByText('Ramesh');
    await userEvent.click(screen.getByRole('button', { name: /rules/i }));
    const field = await screen.findByLabelText(/lates per day cut/i);
    await userEvent.clear(field);
    await userEvent.type(field, '4');
    await userEvent.click(screen.getByRole('button', { name: /save rules/i }));
    await waitFor(() => expect(api.saveRules).toHaveBeenCalledWith(
      'rest1', expect.objectContaining({ latesPerDayCut: 4 }),
    ));
  });

  test('a month with no run yet says so and offers to compute it', async () => {
    api.listRuns.mockResolvedValue({ runs: [] });
    api.getRun.mockRejectedValue(new Error('should not be called'));
    renderPage();
    expect(await screen.findByText(/no pay run/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /compute/i })).toBeInTheDocument();
  });

  test('surfaces a failed load instead of an empty page', async () => {
    api.listRuns.mockRejectedValue({ response: { data: { error: 'payroll blew up' } } });
    renderPage();
    expect(await screen.findByText(/payroll blew up/i)).toBeInTheDocument();
  });

  // Fix wave C2 (finding N3): `approveRun` is deliberately re-callable to
  // resume a mid-loop `LedgerBusyError` — status flips to 'approved' BEFORE
  // the ledger writes, so a crash there leaves `approval.ledgerApplied:
  // false`. Without a control that calls `approveRun` again, that state is
  // stuck after a reload: `payRun`/`payslip`/`payoutSheet` all refuse it, so
  // none of those three should be offered either.
  test('a half-applied approval offers Finish approval, not Mark paid', async () => {
    api.getRun.mockResolvedValue({
      run: run({ status: 'approved', approval: { status: 'approved', byName: 'Owner', at: '2026-10-01T00:00:00.000Z', ledgerApplied: false } }),
      label: 'September 2026',
    });
    renderPage();
    await screen.findByText('Ramesh');
    expect(screen.getByRole('button', { name: /finish approval/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^mark paid$/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /payout sheet/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /payslip/i })).not.toBeInTheDocument();
    expect(screen.getByText(/part.?applied/i)).toBeInTheDocument();
  });

  test('a fully-applied approval offers Mark paid, not Finish approval', async () => {
    api.getRun.mockResolvedValue({
      run: run({ status: 'approved', approval: { status: 'approved', byName: 'Owner', at: '2026-10-01T00:00:00.000Z', ledgerApplied: true } }),
      label: 'September 2026',
    });
    renderPage();
    await screen.findByText('Ramesh');
    expect(screen.getByRole('button', { name: /^mark paid$/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /finish approval/i })).not.toBeInTheDocument();
  });

  test('Finish approval calls the same approveRun path as the draft Approve button', async () => {
    api.getRun.mockResolvedValue({
      run: run({ status: 'approved', approval: { status: 'approved', byName: 'Owner', at: '2026-10-01T00:00:00.000Z', ledgerApplied: false } }),
      label: 'September 2026',
    });
    api.approveRun.mockResolvedValue({ run: run({ status: 'approved', approval: { status: 'approved', byName: 'Owner', at: '2026-10-01T00:00:00.000Z', ledgerApplied: true } }), label: 'September 2026' });
    renderPage();
    await screen.findByText('Ramesh');
    await userEvent.click(screen.getByRole('button', { name: /finish approval/i }));
    // Two-step confirm, same as the draft path — the total is named before commit.
    expect(await screen.findByText(/27,500/)).toBeInTheDocument();
    expect(api.approveRun).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: /^confirm/i }));
    await waitFor(() => expect(api.approveRun).toHaveBeenCalledWith('rest1', 'R1'));
  });

  test("surfaces the server's refusal when approval is blocked", async () => {
    api.approveRun.mockRejectedValue({
      response: { data: { error: 'This month cannot be approved yet — attendance is incomplete (2026-09-12).' } },
    });
    renderPage();
    await screen.findByText('Ramesh');
    await userEvent.click(screen.getByRole('button', { name: /approve/i }));
    await userEvent.click(screen.getByRole('button', { name: /^confirm/i }));
    expect(await screen.findByText(/cannot be approved yet/i)).toBeInTheDocument();
  });

  describe('partial approval', () => {
    const blockedLine = line({
      staffId: 'S2', name: 'Suresh', netPay: 20000, payable: false,
      blockers: [{ date: null, reason: 'no_wage' }],
    });
    const blockers = [{ date: null, staffId: 'S2', reason: 'no_wage' }];

    test('a blocked person does not disable Approve for everyone cleared', async () => {
      api.getRun.mockResolvedValue({ run: run({ lines: [line(), blockedLine], blockers }), label: 'September 2026' });
      renderPage();
      const approve = await screen.findByRole('button', { name: /approve 1 cleared/i });
      expect(approve).toBeEnabled();
    });

    test('the confirmation names only the cleared people and says who is held', async () => {
      api.getRun.mockResolvedValue({ run: run({ lines: [line(), blockedLine], blockers }), label: 'September 2026' });
      renderPage();
      await userEvent.click(await screen.findByRole('button', { name: /approve 1 cleared/i }));
      expect(await screen.findByText(/net pay of ₹27,500\.00 across 1 person/)).toBeInTheDocument();
      expect(screen.getByText(/1 blocked person is held out/)).toBeInTheDocument();
    });

    test('blockers name the person, never the raw staff id', async () => {
      api.getRun.mockResolvedValue({
        run: run({
          lines: [line(), blockedLine],
          blockers: [...blockers, { date: null, staffId: '6ab4d28103ba03ec00d3d900', reason: 'no_wage' }],
        }),
        label: 'September 2026',
      });
      renderPage();
      await screen.findByRole('button', { name: /Ramesh/ });
      expect(screen.getAllByText('Suresh').length).toBeGreaterThan(0);
      expect(screen.queryByText(/6ab4d28103ba03ec00d3d900/)).not.toBeInTheDocument();
      expect(screen.getByText('Former staff member')).toBeInTheDocument();
    });

    test('an approved run with people held offers Approve held, not Mark paid, and no payslip for the held', async () => {
      api.getRun.mockResolvedValue({
        run: run({
          status: 'approved',
          lines: [line({ held: false, ledgerApplied: true }), { ...blockedLine, held: true }],
          blockers,
          approval: { status: 'approved', byName: 'Owner', at: '2026-10-01T10:00:00.000Z', ledgerApplied: true },
        }),
        label: 'September 2026',
      });
      renderPage();
      expect(await screen.findByRole('button', { name: /approve held \(1\)/i })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /mark paid/i })).not.toBeInTheDocument();
      expect(screen.getByText('Held')).toBeInTheDocument();
      expect(screen.getAllByRole('button', { name: /payslip/i })).toHaveLength(1);
    });

    test('Approve held calls approveRun again', async () => {
      api.getRun.mockResolvedValue({
        run: run({
          status: 'approved',
          lines: [line({ held: false, ledgerApplied: true }), { ...blockedLine, held: true }],
          blockers,
          approval: { status: 'approved', byName: 'Owner', at: '2026-10-01T10:00:00.000Z', ledgerApplied: true },
        }),
        label: 'September 2026',
      });
      api.approveRun.mockResolvedValue({ run: run({ status: 'approved' }), label: 'September 2026' });
      renderPage();
      await userEvent.click(await screen.findByRole('button', { name: /approve held/i }));
      await userEvent.click(screen.getByRole('button', { name: /^confirm/i }));
      await waitFor(() => expect(api.approveRun).toHaveBeenCalledWith('rest1', 'R1'));
    });
  });

  // R31: Ops penalties come out of net pay AFTER advance recovery. They are
  // shown only when there is one, so a run with none looks exactly as before.
  test('shows Ops penalties on the line and in the run totals when penaltyDeducted > 0', async () => {
    api.getRun.mockResolvedValue({
      run: run({
        lines: [line({ penaltyDeducted: 750 })],
        totals: { gross: 30500, deductions: 2500, incentives: 500, advanceRecovered: 1000, penalties: 750, netPay: 26750, headcount: 1 },
      }),
      label: 'September 2026',
    });
    renderPage();
    await screen.findByText('Ramesh');
    expect(screen.getByText(/Ops penalties/)).toBeInTheDocument();
    expect(screen.getByText('−₹750.00', { exact: false, selector: 'span.block' })).toBeInTheDocument();
    expect(screen.getByText(/Total ops penalties/)).toBeInTheDocument();
  });

  test('shows no Ops penalties text when penaltyDeducted is 0', async () => {
    api.getRun.mockResolvedValue({
      run: run({ lines: [line({ penaltyDeducted: 0 })], totals: { ...run().totals, penalties: 0 } }),
      label: 'September 2026',
    });
    renderPage();
    await screen.findByText('Ramesh');
    expect(screen.queryByText(/ops penalties/i)).not.toBeInTheDocument();
  });
});
