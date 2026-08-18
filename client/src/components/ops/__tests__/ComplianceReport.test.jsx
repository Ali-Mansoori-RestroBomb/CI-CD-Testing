import { describe, it, expect } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import ComplianceReport from '../ComplianceReport.jsx';

const report = (over = {}) => ({
  from: '2026-07-20', to: '2026-08-18',
  totals: {
    owed: 40, done: 34, rate: 85, neverFired: 7, autoDone: 12,
    onTime: 9, onTimeOf: 11, flagged: 3, resubmissions: 2,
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
