import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../../../../api/hr.js', () => ({
  listAdjustments: vi.fn(),
  recordAdjustment: vi.fn(),
  approveAdjustment: vi.fn(),
  rejectAdjustment: vi.fn(),
  voidAdjustment: vi.fn(),
  markIncentivePaid: vi.fn(),
  markPenaltySettled: vi.fn(),
  listPeople: vi.fn(),
}));

const { getMockUser, setMockUser } = vi.hoisted(() => {
  let user = { restaurantId: 'rest1', role: 'owner' };
  return { getMockUser: () => user, setMockUser: (u) => { user = u; } };
});
vi.mock('../../../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ user: getMockUser() }),
}));

import * as hrApi from '../../../../api/hr.js';
import AdjustmentsPage from '../AdjustmentsPage.jsx';

const renderPage = () => render(<MemoryRouter><AdjustmentsPage /></MemoryRouter>);

const payload = (over = {}) => ({
  rows: [
    { _id: 'A1', staffId: 'S1', kind: 'advance', amount: 5000, paymentMode: 'cash', occurredAt: '2026-09-01T00:00:00.000Z', approval: { status: 'approved' }, voided: { isVoided: false }, paidAt: null },
    { _id: 'A2', staffId: 'S2', kind: 'advance', amount: 2000, paymentMode: 'cash', occurredAt: '2026-09-02T00:00:00.000Z', approval: { status: 'pending' }, voided: { isVoided: false }, paidAt: null },
  ],
  balances: [{ staffId: 'S1', name: 'Ramesh', advanceOutstanding: 5000, incentiveOwed: 0 }],
  ...over,
});

// resetAllMocks, not clearAllMocks: `clear` leaves an unconsumed
// mockResolvedValueOnce queued, which leaks into the next test and makes
// failures order-dependent.
beforeEach(() => {
  vi.resetAllMocks();
  setMockUser({ restaurantId: 'rest1', role: 'owner' });
  hrApi.listPeople.mockResolvedValue([
    { staffId: 'S1', name: 'Ramesh', role: 'kitchen', employment: {} },
    { staffId: 'S2', name: 'Sunita', role: 'cashier', employment: {} },
  ]);
});

describe('AdjustmentsPage', () => {
  test('shows who owes what', async () => {
    hrApi.listAdjustments.mockResolvedValue(payload());
    renderPage();
    expect(await screen.findByText('Ramesh')).toBeInTheDocument();
    expect(screen.getByText(/5,?000/)).toBeInTheDocument();
  });

  test('shows an owner the pending queue', async () => {
    hrApi.listAdjustments.mockResolvedValue(payload());
    renderPage();
    expect(await screen.findByText(/pending approval/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /approve/i })).toBeInTheDocument();
  });

  test('does not offer approval to a manager', async () => {
    setMockUser({ restaurantId: 'rest1', role: 'manager' });
    hrApi.listAdjustments.mockResolvedValue(payload());
    renderPage();
    await screen.findByText('Ramesh');
    expect(screen.queryByRole('button', { name: /approve/i })).not.toBeInTheDocument();
  });

  test('approving refreshes the list so the balance is not stale', async () => {
    hrApi.listAdjustments.mockResolvedValue(payload());
    hrApi.approveAdjustment.mockResolvedValue({});
    renderPage();
    await screen.findByText('Ramesh');
    await userEvent.click(screen.getByRole('button', { name: /approve/i }));
    await waitFor(() => expect(hrApi.approveAdjustment).toHaveBeenCalledWith(expect.anything(), 'A2'));
    await waitFor(() => expect(hrApi.listAdjustments).toHaveBeenCalledTimes(2));
  });

  test('surfaces a failed load instead of an empty page', async () => {
    hrApi.listAdjustments.mockRejectedValue({ response: { data: { error: 'ledger blew up' } } });
    renderPage();
    expect(await screen.findByText(/ledger blew up/i)).toBeInTheDocument();
  });

  test('says so plainly when nobody owes anything', async () => {
    hrApi.listAdjustments.mockResolvedValue({ rows: [], balances: [] });
    renderPage();
    expect(await screen.findByText(/no outstanding/i)).toBeInTheDocument();
  });

  // Review finding: voiding an approved advance leaves its approved
  // repayments standing, so the person is owed that money back. The server
  // reports it as its own figure (`overRecovered`) rather than clamping it
  // away; the screen has to say so, and has to keep it apart from an
  // incentive — the two are owed for entirely different reasons and a single
  // summed number is unexplainable the moment it is disputed.
  test('money repaid beyond the advance is shown, and never summed with an incentive', async () => {
    hrApi.listAdjustments.mockResolvedValue({
      rows: [
        { _id: 'C1', staffId: 'S1', kind: 'advance', amount: 5000, paymentMode: 'cash', occurredAt: '2026-09-01T00:00:00.000Z', approval: { status: 'approved' }, voided: { isVoided: true }, paidAt: null },
        { _id: 'C2', staffId: 'S1', kind: 'repayment', amount: 2000, paymentMode: 'cash', occurredAt: '2026-09-02T00:00:00.000Z', approval: { status: 'approved' }, voided: { isVoided: false }, paidAt: null },
      ],
      balances: [{ staffId: 'S1', name: 'Ramesh', advanceOutstanding: 0, incentiveOwed: 1500, overRecovered: 2000 }],
    });
    renderPage();

    await screen.findByText('Ramesh');
    expect(screen.getByText(/over-repaid/i)).toBeInTheDocument();
    expect(screen.getByText('₹2,000')).toBeInTheDocument();
    expect(screen.getByText(/^incentive$/i)).toBeInTheDocument();
    expect(screen.getByText('₹1,500')).toBeInTheDocument();
    expect(screen.queryByText('₹3,500')).not.toBeInTheDocument();
  });

  // Review finding: the server (staffAdjustment.controller.js:96) omits
  // anyone from `balances` whose advanceOutstanding and incentiveOwed are
  // both zero — including someone who fully repaid an advance. Without a
  // second way in, that person's ledger becomes unreachable from the UI the
  // moment they're settled, which is exactly when a dispute is most likely
  // to ask for it. Sunita/S2 here has two approved rows (a 3000 advance,
  // fully repaid) that net to zero, so she is deliberately absent from
  // `balances` — same shape the real server would return.
  test('a settled person is still reachable, and their ledger shows their rows', async () => {
    hrApi.listAdjustments.mockResolvedValue({
      rows: [
        { _id: 'B1', staffId: 'S1', kind: 'advance', amount: 5000, paymentMode: 'cash', occurredAt: '2026-09-01T00:00:00.000Z', approval: { status: 'approved' }, voided: { isVoided: false }, paidAt: null },
        { _id: 'B2', staffId: 'S2', kind: 'advance', amount: 3000, paymentMode: 'cash', occurredAt: '2026-08-25T00:00:00.000Z', approval: { status: 'approved' }, voided: { isVoided: false }, paidAt: null },
        { _id: 'B3', staffId: 'S2', kind: 'repayment', amount: 3000, paymentMode: 'cash', occurredAt: '2026-08-30T00:00:00.000Z', approval: { status: 'approved' }, voided: { isVoided: false }, paidAt: null },
      ],
      balances: [{ staffId: 'S1', name: 'Ramesh', advanceOutstanding: 5000, incentiveOwed: 0 }],
    });
    renderPage();

    await screen.findByText('Ramesh');
    const settledEntry = screen.getByText('Sunita');
    expect(settledEntry).toBeInTheDocument();
    expect(screen.getByText(/settled/i)).toBeInTheDocument();
    expect(screen.queryByText(/awaiting approval/i)).not.toBeInTheDocument();

    await userEvent.click(settledEntry);

    expect(await screen.findByRole('heading', { name: 'Sunita' })).toBeInTheDocument();
    expect(screen.getByText('Repayment')).toBeInTheDocument();
    expect(screen.getAllByText(/3,?000/)).toHaveLength(2);
  });

  // Review finding: "Settled — no outstanding balance" swept up anyone with
  // no non-zero balance, INCLUDING someone whose only row is still pending.
  // A pending advance counts toward nothing yet; it has not been settled, it
  // has not been decided. Filing it under "settled" is a false headline on a
  // money screen.
  test('someone whose only row is still pending is awaiting approval, not settled', async () => {
    hrApi.listAdjustments.mockResolvedValue(payload());
    renderPage();
    await screen.findByText('Ramesh');
    expect(screen.getByText(/awaiting approval/i)).toBeInTheDocument();
    expect(screen.queryByText(/settled/i)).not.toBeInTheDocument();
  });

  // The manager view is where the mislabel actually bit: the pending queue is
  // owner-only, so "Settled" was the ONLY thing this page said about an
  // advance the manager had just recorded.
  test('a manager who just recorded an advance is told it is awaiting approval', async () => {
    setMockUser({ restaurantId: 'rest1', role: 'manager' });
    hrApi.listAdjustments.mockResolvedValue({
      rows: [
        { _id: 'M1', staffId: 'S2', kind: 'advance', amount: 5000, paymentMode: 'cash', occurredAt: '2026-09-02T00:00:00.000Z', approval: { status: 'pending' }, voided: { isVoided: false }, paidAt: null },
      ],
      balances: [],
    });
    renderPage();

    expect(await screen.findByText(/awaiting approval/i)).toBeInTheDocument();
    expect(screen.getByText('Sunita')).toBeInTheDocument();
    expect(screen.queryByText(/settled/i)).not.toBeInTheDocument();
    // The owner-only approval queue stays hidden — that part was correct.
    expect(screen.queryByText(/^pending approval$/i)).not.toBeInTheDocument();
    // ...and the loudest text on the page no longer contradicts the chip below it.
    expect(screen.queryByText(/the business owes nobody/i)).not.toBeInTheDocument();
    expect(screen.getByText('Nothing counted yet.')).toBeInTheDocument();
  });

  // The reassuring wording is still correct when it is actually true.
  test('says the business owes nobody only when nothing is pending either', async () => {
    setMockUser({ restaurantId: 'rest1', role: 'manager' });
    hrApi.listAdjustments.mockResolvedValue({ rows: [], balances: [] });
    renderPage();

    expect(await screen.findByText(/the business owes nobody/i)).toBeInTheDocument();
    expect(screen.queryByText('Nothing counted yet.')).not.toBeInTheDocument();
  });

  // Fix wave C1: money already withheld from a paid wage cannot be
  // un-withheld. A sibling server task refuses `POST .../void` for any row
  // carrying a `payRunId`; the button must stop being offered so the owner
  // never reaches that refusal by clicking a control that promised something
  // the server won't do. A hand-recorded row (no `payRunId`) is unaffected —
  // it keeps its Void action.
  test("a pay run's own ledger row offers no Void control, a hand-recorded row still does", async () => {
    hrApi.listAdjustments.mockResolvedValue({
      rows: [
        { _id: 'PR1', staffId: 'S1', kind: 'repayment', amount: 1000, paymentMode: 'cash', occurredAt: '2026-09-05T00:00:00.000Z', approval: { status: 'approved' }, voided: { isVoided: false }, paidAt: null, payRunId: 'RUN1', note: 'Payroll deduction' },
        { _id: 'HR1', staffId: 'S1', kind: 'advance', amount: 5000, paymentMode: 'cash', occurredAt: '2026-09-01T00:00:00.000Z', approval: { status: 'approved' }, voided: { isVoided: false }, paidAt: null, note: 'Hand recorded' },
      ],
      balances: [{ staffId: 'S1', name: 'Ramesh', advanceOutstanding: 5000, incentiveOwed: 0 }],
    });
    renderPage();

    await userEvent.click(await screen.findByText('Ramesh'));
    await screen.findByText(/Payroll deduction/);
    await screen.findByText(/Hand recorded/);

    // Exactly one Void control — on the hand-recorded row, not the payroll one.
    expect(screen.getAllByRole('button', { name: /^void$/i })).toHaveLength(1);
  });

  describe('penalty (system-only)', () => {
    const penaltyPayload = () => ({
      rows: [
        { _id: 'P1', staffId: 'S1', kind: 'penalty', amount: 150, paymentMode: 'payroll', occurredAt: '2026-09-01T00:00:00.000Z', approval: { status: 'approved' }, voided: { isVoided: false }, paidAt: null, settledAt: null },
      ],
      balances: [{ staffId: 'S1', name: 'Ramesh', advanceOutstanding: 0, incentiveOwed: 0, overRecovered: 0, penaltyOwed: 150 }],
    });

    test('shows penalty owed in the balances and a Penalty label on the row', async () => {
      hrApi.listAdjustments.mockResolvedValue(penaltyPayload());
      renderPage();
      await userEvent.click(await screen.findByRole('button', { name: 'Ramesh' }));
      expect(screen.getByText('Penalty owed')).toBeInTheDocument();
      expect(screen.getAllByText('Penalty').length).toBeGreaterThan(0);
    });

    const pen = (over) => ({ _id: 'P1', staffId: 'S1', kind: 'penalty', amount: 150, paymentMode: 'payroll', occurredAt: '2026-09-01T00:00:00.000Z', approval: { status: 'approved' }, voided: { isVoided: false }, paidAt: null, settledAt: null, ...over });
    const openLedger = async (rows) => {
      hrApi.listAdjustments.mockResolvedValue({ rows, balances: [{ staffId: 'S1', name: 'Ramesh', advanceOutstanding: 0, incentiveOwed: 0, overRecovered: 0, penaltyOwed: 150 }] });
      renderPage();
      await userEvent.click(await screen.findByRole('button', { name: 'Ramesh' }));
    };

    test('an owner can mark an unsettled penalty settled, and the list refreshes', async () => {
      hrApi.markPenaltySettled.mockResolvedValue({});
      await openLedger([pen({ note: 'Grill skipped' })]);
      await userEvent.click(await screen.findByRole('button', { name: /mark settled/i }));
      await waitFor(() => expect(hrApi.markPenaltySettled).toHaveBeenCalledWith('rest1', 'P1'));
      await waitFor(() => expect(hrApi.listAdjustments).toHaveBeenCalledTimes(2));
    });

    test('Mark settled is not offered on a settled, voided or pay-run penalty', async () => {
      await openLedger([
        pen({ _id: 'P2', settledAt: '2026-09-03T00:00:00.000Z', note: 'settled one' }),
        pen({ _id: 'P3', voided: { isVoided: true, reason: 'x' }, note: 'voided one' }),
        pen({ _id: 'P4', payRunId: 'RUN1', note: 'payroll one' }),
      ]);
      await screen.findByText(/settled one/);
      expect(screen.queryByRole('button', { name: /mark settled/i })).not.toBeInTheDocument();
      // A settled penalty says so.
      expect(screen.getByText('Settled')).toBeInTheDocument();
    });

    test('a manager sees no Mark settled', async () => {
      setMockUser({ restaurantId: 'rest1', role: 'manager' });
      await openLedger([pen({ note: 'unsettled' })]);
      await screen.findByText(/unsettled/);
      expect(screen.queryByRole('button', { name: /mark settled/i })).not.toBeInTheDocument();
    });

    test('a row from an Ops case offers no Void (the case is reversed instead)', async () => {
      await openLedger([
        pen({ _id: 'P5', opsCaseId: 'C1', note: 'from a case' }),
        { _id: 'HR1', staffId: 'S1', kind: 'advance', amount: 500, paymentMode: 'cash', occurredAt: '2026-09-01T00:00:00.000Z', approval: { status: 'approved' }, voided: { isVoided: false }, paidAt: null, note: 'Hand recorded' },
      ]);
      await screen.findByText(/from a case/);
      expect(screen.getAllByRole('button', { name: /^void$/i })).toHaveLength(1);
    });

    test('the record form does not offer penalty', async () => {
      hrApi.listAdjustments.mockResolvedValue(penaltyPayload());
      renderPage();
      await screen.findByText('Ramesh');
      await userEvent.click(screen.getByRole('button', { name: /record adjustment/i }));
      expect(screen.getByRole('button', { name: 'Advance' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Incentive' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Penalty' })).not.toBeInTheDocument();
    });
  });
});
