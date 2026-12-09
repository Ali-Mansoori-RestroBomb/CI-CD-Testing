import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('../../../api/opsIncentives.js', () => ({
  getPeopleReport: vi.fn(),
  downloadPeopleCsv: vi.fn(),
}));
import * as api from '../../../api/opsIncentives.js';
import PeopleReport from '../PeopleReport.jsx';

const REPORT = {
  from: '2026-10-16', to: '2026-10-22',
  people: [
    {
      staffId: 's1', name: 'Asha', role: 'cashier', restaurantId: 'r1', branchName: 'Bandra',
      done: 1, late: 1, missed: 2, sentBack: 1, owed: 5, rate: 40,
      penalties: 1500, incentives: 0, unsettled: 750,
      items: [
        { ymd: '2026-10-20', label: 'Clean counter', outcome: 'done', doneAt: '2026-10-20T05:30:00.000Z', photoUrls: ['https://x/p1.jpg'], caseIds: [] },
        { ymd: '2026-10-19', label: 'Open till', outcome: 'late', doneAt: '2026-10-19T05:30:00.000Z', photoUrls: [], caseIds: [] },
        {
          ymd: '2026-10-18',
          label: 'Count cash',
          outcome: 'missed',
          doneAt: null,
          photoUrls: [],
          caseIds: ['c1'],
          penalty: 500,
          caseAdjustments: [{ caseId: 'c1', effect: 'penalty', amount: 500 }],
        },
        { ymd: '2026-10-17', label: 'Wipe tables', outcome: 'sent_back', doneAt: null, photoUrls: [], caseIds: [] },
      ],
    },
    {
      staffId: 's2', name: 'Bala', role: 'kitchen', restaurantId: 'r1', branchName: 'Bandra',
      done: 4, late: 0, missed: 0, sentBack: 0, owed: 4, rate: 100,
      penalties: 0, incentives: 1200, unsettled: 0, items: [],
    },
  ],
  noOneToCharge: [{ ymd: '2026-10-21', label: 'Mop floor', role: 'supervisor', restaurantId: 'r1', outcome: 'missed' }],
};

beforeEach(() => {
  vi.resetAllMocks();
  api.getPeopleReport.mockResolvedValue(REPORT);
  api.downloadPeopleCsv.mockResolvedValue(new Blob(['a,b']));
  URL.createObjectURL = vi.fn(() => 'blob:x');
  URL.revokeObjectURL = vi.fn();
});

describe('PeopleReport', () => {
  it('lists people worst-first with counts and rupees', async () => {
    render(<PeopleReport scope={{ restaurantId: 'r1' }} />);
    const rows = await screen.findAllByTestId('people-row');
    expect(rows).toHaveLength(2);
    expect(within(rows[0]).getByText('Asha')).toBeInTheDocument();
    expect(within(rows[0]).getByText('40%')).toBeInTheDocument();
    expect(within(rows[0]).getByText('₹1,500')).toBeInTheDocument();
    expect(within(rows[0]).getByText('₹750')).toBeInTheDocument();
    expect(within(rows[1]).getByText('Bala')).toBeInTheDocument();
    expect(within(rows[1]).getByText('₹1,200')).toBeInTheDocument();
  });

  it('expands a person into day-by-day items with the four outcome labels', async () => {
    render(<PeopleReport scope={{ restaurantId: 'r1' }} />);
    await userEvent.click(await screen.findByRole('button', { name: /Asha/ }));
    const list = screen.getByTestId('people-items');
    for (const l of ['Done', 'Late', 'Missed', 'Sent back']) {
      expect(within(list).getByText(l)).toBeInTheDocument();
    }
    expect(within(list).getByText('Clean counter')).toBeInTheDocument();
    expect(within(list).getByText('₹500')).toBeInTheDocument();
    expect(within(list).getByText('(Case: c1)')).toBeInTheDocument();
    expect(within(list).getByRole('link', { name: /photo/i })).toHaveAttribute('href', 'https://x/p1.jpg');
  });

  it('shows the No one to charge section', async () => {
    render(<PeopleReport scope={{ restaurantId: 'r1' }} />);
    const sec = await screen.findByTestId('no-one-to-charge');
    expect(within(sec).getByText('No one to charge')).toBeInTheDocument();
    expect(within(sec).getByText(/Mop floor/)).toBeInTheDocument();
    expect(within(sec).getByText(/supervisor/i)).toBeInTheDocument();
  });

  it('shows the empty state', async () => {
    api.getPeopleReport.mockResolvedValue({ from: 'a', to: 'b', people: [], noOneToCharge: [] });
    render(<PeopleReport scope={{ restaurantId: 'r1' }} />);
    expect(await screen.findByText('Nothing judged in this range yet. Days are judged two days later.')).toBeInTheDocument();
  });

  it('shows the server message on error', async () => {
    api.getPeopleReport.mockRejectedValue({ response: { data: { error: 'Pick at most 92 days.' } } });
    render(<PeopleReport scope={{ restaurantId: 'r1' }} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Pick at most 92 days.');
  });

  it('refetches with the outcome param when the outcome changes', async () => {
    render(<PeopleReport scope={{ restaurantId: 'r1' }} />);
    await screen.findAllByTestId('people-row');
    await userEvent.selectOptions(screen.getByLabelText('Outcome'), 'sent_back');
    await waitFor(() => {
      const last = api.getPeopleReport.mock.calls.at(-1);
      expect(last[0]).toEqual({ restaurantId: 'r1' });
      expect(last[1]).toMatchObject({ outcome: 'sent_back' });
    });
  });

  it('chain mode: branch select adds restaurantId to the query', async () => {
    render(<PeopleReport scope={{}} branches={[{ restaurantId: 'r1', name: 'Bandra' }, { restaurantId: 'r2', name: 'Juhu' }]} />);
    await screen.findAllByTestId('people-row');
    await userEvent.selectOptions(screen.getByLabelText('Branch'), 'r2');
    await waitFor(() => expect(api.getPeopleReport.mock.calls.at(-1)[1]).toMatchObject({ restaurantId: 'r2' }));
  });

  it('Download CSV requests people.csv with the current filters', async () => {
    render(<PeopleReport scope={{ restaurantId: 'r1' }} />);
    await screen.findAllByTestId('people-row');
    await userEvent.selectOptions(screen.getByLabelText('Outcome'), 'missed');
    await waitFor(() => expect(api.getPeopleReport.mock.calls.at(-1)[1]).toMatchObject({ outcome: 'missed' }));
    await userEvent.click(screen.getByRole('button', { name: 'Download CSV' }));
    await waitFor(() => expect(api.downloadPeopleCsv).toHaveBeenCalled());
    const [scope, params] = api.downloadPeopleCsv.mock.calls[0];
    expect(scope).toEqual({ restaurantId: 'r1' });
    expect(params).toMatchObject({ outcome: 'missed' });
    expect(params.from).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});
