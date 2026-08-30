import { describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ComplianceReport from '../ComplianceReport.jsx';

const report = (over = {}) => ({
  from: '2026-07-20', to: '2026-08-18',
  totals: {
    owed: 40, done: 34, rate: 85, neverFired: 7, autoDone: 12,
    onTime: 9, onTimeOf: 11, flagged: 3, resubmissions: 2, trendDirection: 'up',
    bySource: { checklist: 31, task: 9 },
  },
  people: [
    { staffId: 'p1', name: 'Ramesh', owed: 20, done: 13, rate: 65, missed: ['Deep clean the fryer'] },
    { staffId: 'p2', name: 'Priya', owed: 6, done: 6, rate: 100, missed: [] },
  ],
  unclaimed: [{ role: 'kitchen', count: 4, labels: ['Wipe the pass'] }],
  tasks: [
    { key: 'k1', label: 'Deep clean the fryer', source: 'task', owed: 8, done: 2, rate: 25 },
    { key: 'k2', label: 'Open the till', source: 'checklist', owed: 30, done: 30, rate: 100 },
  ],
  trend: [
    { ymd: '2026-08-16', owed: 5, done: 4, rate: 80 },
    { ymd: '2026-08-17', owed: 5, done: 5, rate: 100 },
  ],
  photos: [{ url: 'https://x/1.jpg', label: 'Opening photo', ymd: '2026-08-17', doerName: 'Ramesh', source: 'checklist' }],
  ...over,
});

describe('ComplianceReport', () => {
  it('shows the headline rate with the count it is over', () => {
    render(<ComplianceReport report={report()} />);
    expect(screen.getByText('85%')).toBeInTheDocument();
    // The denominator must always be visible — a bare percentage invites the
    // wrong comparison between a 3-item person and a 40-item one.
    expect(screen.getByText(/34 of 40/i)).toBeInTheDocument();
  });

  it('reports never_fired as its own count, OUTSIDE the percentage', () => {
    render(<ComplianceReport report={report()} />);
    const nf = screen.getByTestId('never-fired');
    expect(nf).toHaveTextContent('7');
    expect(nf).toHaveTextContent(/not counted|excluded/i);
  });

  it('says nothing was due rather than showing 0% when there was no work', () => {
    const r = report({ totals: { ...report().totals, owed: 0, done: 0, rate: null } });
    render(<ComplianceReport report={r} />);
    expect(screen.getByText(/no work was due/i)).toBeInTheDocument();
    expect(screen.queryByText('0%')).not.toBeInTheDocument();
  });

  it('shows every person with their volume beside their rate', () => {
    render(<ComplianceReport report={report()} />);
    const people = screen.getByTestId('people');
    expect(within(people).getByText('Ramesh')).toBeInTheDocument();
    expect(within(people).getByText(/13 of 20/)).toBeInTheDocument();
    expect(within(people).getByText('Priya')).toBeInTheDocument();
    expect(within(people).getByText(/6 of 6/)).toBeInTheDocument();
  });

  it('shows unclaimed role work as its own thing, not blamed on a person', () => {
    render(<ComplianceReport report={report()} />);
    const u = screen.getByTestId('unclaimed');
    expect(u).toHaveTextContent(/kitchen/i);
    expect(u).toHaveTextContent('4');
  });

  it('shows which task fails most, so a bad checklist line is visible', () => {
    render(<ComplianceReport report={report()} />);
    const tasks = screen.getByTestId('tasks');
    expect(within(tasks).getByText('Deep clean the fryer')).toBeInTheDocument();
    expect(within(tasks).getByText(/2 of 8/)).toBeInTheDocument();
  });

  it('shows the day-by-day trend', () => {
    render(<ComplianceReport report={report()} />);
    // The day-by-day SECTION, not the direction arrow — two different things
    // that briefly shared a test id.
    const trend = screen.getByTestId('trend');
    expect(within(trend).getAllByRole('listitem')).toHaveLength(2);
  });

  it('lists photo proof with who and when', () => {
    render(<ComplianceReport report={report()} />);
    const photos = screen.getByTestId('photos');
    expect(within(photos).getByText(/opening photo/i)).toBeInTheDocument();
    expect(within(photos).getByText(/ramesh/i)).toBeInTheDocument();
  });

  it('shows on-time and flags as their own columns, never folded into the rate', () => {
    render(<ComplianceReport report={report()} />);
    expect(screen.getByTestId('on-time')).toHaveTextContent(/9 of 11/);
    expect(screen.getByTestId('flagged')).toHaveTextContent('3');
  });

  it('handles an empty report without crashing', () => {
    render(<ComplianceReport report={{
      from: '2026-08-01', to: '2026-08-18',
      totals: { owed: 0, done: 0, rate: null, neverFired: 0, autoDone: 0, onTime: 0, onTimeOf: 0, flagged: 0, resubmissions: 0, bySource: { checklist: 0, task: 0 } },
      people: [], unclaimed: [], tasks: [], trend: [], photos: [],
    }} />);
    expect(screen.getByText(/no work was due/i)).toBeInTheDocument();
  });
});

describe('ComplianceReport — awards', () => {
  it('renders exactly as before when no onAward is given', () => {
    // The component is SHARED between the outlet tab and the chain drill-in.
    // A caller that cannot award must see no trace of awarding.
    render(<ComplianceReport report={report()} />);
    expect(screen.queryByRole('button', { name: /award/i })).not.toBeInTheDocument();
  });

  it('offers an Award control per person once onAward is given', () => {
    render(<ComplianceReport report={report()} onAward={vi.fn()} awards={[]} />);
    // Two people in the fixture, two buttons — and the headline is not one of
    // them, which a looser matcher would have counted.
    expect(screen.getAllByRole('button', { name: /^award$/i })).toHaveLength(2);
  });

  it('marks somebody who already holds an award, and offers no second one', () => {
    render(<ComplianceReport
      report={report()}
      onAward={vi.fn()}
      awards={[{ _id: 'aw1', staffId: 'p1', staffName: 'Ramesh', reason: 'Best month' }]}
    />);
    const people = screen.getByTestId('people');
    expect(within(people).getByText(/awarded/i)).toBeInTheDocument();
    // Ramesh is done; only Priya can still be awarded.
    expect(screen.getAllByRole('button', { name: /^award$/i })).toHaveLength(1);
  });

  it('sends the person and the reason, and nothing about notifying them', async () => {
    const onAward = vi.fn();
    render(<ComplianceReport report={report()} onAward={onAward} awards={[]} />);
    await userEvent.click(screen.getAllByRole('button', { name: /^award$/i })[0]);
    await userEvent.type(screen.getByLabelText(/why/i), 'Best on-time record');
    await userEvent.click(screen.getByRole('button', { name: /save award/i }));

    expect(onAward).toHaveBeenCalledOnce();
    expect(onAward.mock.calls[0][0]).toEqual({ staffId: 'p1', reason: 'Best on-time record' });
  });

  it('never claims the employee was told', () => {
    // Silence is the decision. Copy implying otherwise would make the record
    // a lie the first time somebody read it.
    const { container } = render(<ComplianceReport
      report={report()} onAward={vi.fn()}
      awards={[{ _id: 'aw1', staffId: 'p1', staffName: 'Ramesh' }]}
    />);
    expect(container.textContent).not.toMatch(/notified|informed|told them|they were sent/i);
  });

  it('an award for somebody not in this range does not mark anyone', () => {
    render(<ComplianceReport
      report={report()} onAward={vi.fn()}
      awards={[{ _id: 'aw9', staffId: 'nobody-here', staffName: 'Ghost' }]}
    />);
    expect(screen.getAllByRole('button', { name: /^award$/i })).toHaveLength(2);
  });
});

describe('ComplianceReport — trend', () => {
  it('shows which way the rate is heading, beside the level not instead of it', () => {
    render(<ComplianceReport report={report()} />);
    expect(screen.getByTestId('trend-direction')).toHaveTextContent(/improving/i);
    expect(screen.getByText('85%')).toBeInTheDocument();
  });

  it('says slipping when it is slipping', () => {
    render(<ComplianceReport report={report({ totals: { ...report().totals, trendDirection: 'down' } })} />);
    expect(screen.getByTestId('trend-direction')).toHaveTextContent(/slipping/i);
  });

  it('draws no arrow when there is not enough history to claim one', () => {
    // null is an admission, not 'flat'. An arrow off three days would be
    // inventing information.
    render(<ComplianceReport report={report({ totals: { ...report().totals, trendDirection: null } })} />);
    expect(screen.queryByTestId('trend-direction')).not.toBeInTheDocument();
  });
});
