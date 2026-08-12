import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import RecurrenceEditor from '../RecurrenceEditor.jsx';
// The REAL engine, not a re-implementation of it (task-8 review round 2,
// Important 1 + 2: "tests that exercise the real appliesOn semantics, not
// just the component's internal state"). opsRecurrence.service.js has zero
// imports of its own — it's a pure function over plain data — so importing
// it directly across the client/server boundary is safe: no server-only
// globals, no DB, nothing this test environment can't satisfy.
import { appliesOn } from '../../../../../server/src/services/opsRecurrence.service.js';

describe('RecurrenceEditor', () => {
  it('offers the four kinds as plain choices, not a cron box', async () => {
    render(<RecurrenceEditor value={{ kind: 'daily' }} onChange={() => {}} />);
    const select = screen.getByLabelText(/repeats/i);
    const values = Array.from(select.querySelectorAll('option')).map((o) => o.value);
    expect(values).toEqual(['daily', 'weekly', 'monthly', 'interval']);
  });

  it('asks for days only when weekly', async () => {
    const { rerender } = render(<RecurrenceEditor value={{ kind: 'daily' }} onChange={() => {}} />);
    expect(screen.queryByRole('button', { name: 'Mon' })).toBeNull();
    rerender(<RecurrenceEditor value={{ kind: 'weekly', daysOfWeek: [] }} onChange={() => {}} />);
    expect(screen.getByRole('button', { name: 'Mon' })).toBeInTheDocument();
  });

  it('reports a chosen weekday upward', async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(<RecurrenceEditor value={{ kind: 'weekly', daysOfWeek: [] }} onChange={onChange} />);
    await user.click(screen.getByRole('button', { name: 'Sun' }));
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ kind: 'weekly', daysOfWeek: [0] }));
  });

  it('warns that a monthly date past 28 will skip short months', async () => {
    // The engine does not clamp — a task on the 31st simply does not occur in
    // September — so the builder has to say so rather than let it surprise
    // someone in February.
    render(<RecurrenceEditor value={{ kind: 'monthly', daysOfMonth: [31] }} onChange={() => {}} />);
    expect(screen.getByText(/months that are shorter/i)).toBeInTheDocument();
  });

  it('asks for an interval and a start date when every-N-days', async () => {
    render(<RecurrenceEditor value={{ kind: 'interval', everyNDays: 3, startDate: '2026-08-10' }} onChange={() => {}} />);
    expect(screen.getByLabelText(/every how many days/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/starting/i)).toBeInTheDocument();
  });
});

// ADDITIONS beyond the brief (task-8 review round 2, Important 1): each of
// these six shapes returns `false` from the real `appliesOn` for every date
// tried below — never true, on any date — yet each passes Mongoose
// validation, so before this fix Save would say "Saved." for a task that
// then never appears on Today with nothing explaining why.
const SAMPLE_DATES = [
  '2026-01-01', '2026-01-15', '2026-01-31', // Jan, 31 days, several weekdays
  '2026-02-01', '2026-02-28', // Feb 2026 — not a leap year, 28 days
  '2026-04-30', // Apr, 30 days
  '2026-08-13', '2026-08-20', '2026-08-31',
  '2026-12-25',
];
const neverFires = (recurrence) => SAMPLE_DATES.every((d) => appliesOn(recurrence, d) === false);

describe('RecurrenceEditor — unfireable shapes are warned about (task-8 review, Important 1)', () => {
  it('weekly with no days picked never fires, and is warned about', () => {
    const shape = { kind: 'weekly', daysOfWeek: [] };
    expect(neverFires(shape)).toBe(true);
    render(<RecurrenceEditor value={shape} onChange={() => {}} />);
    expect(screen.getByText(/pick at least one day/i)).toBeInTheDocument();
  });

  it('monthly with no dates picked never fires, and is warned about', () => {
    const shape = { kind: 'monthly', daysOfMonth: [] };
    expect(neverFires(shape)).toBe(true);
    render(<RecurrenceEditor value={shape} onChange={() => {}} />);
    expect(screen.getByText(/pick at least one date/i)).toBeInTheDocument();
  });

  it('everyNDays: 0 never fires, and is warned about', () => {
    const shape = { kind: 'interval', everyNDays: 0, startDate: '2026-01-01' };
    expect(neverFires(shape)).toBe(true);
    render(<RecurrenceEditor value={shape} onChange={() => {}} />);
    expect(screen.getByText(/repeat count of at least 1 day/i)).toBeInTheDocument();
  });

  it('a negative everyNDays never fires, and is warned about', () => {
    const shape = { kind: 'interval', everyNDays: -3, startDate: '2026-01-01' };
    expect(neverFires(shape)).toBe(true);
    render(<RecurrenceEditor value={shape} onChange={() => {}} />);
    expect(screen.getByText(/repeat count of at least 1 day/i)).toBeInTheDocument();
  });

  it('a blank everyNDays never fires, and is warned about', () => {
    const shape = { kind: 'interval', everyNDays: '', startDate: '2026-01-01' };
    expect(neverFires(shape)).toBe(true);
    render(<RecurrenceEditor value={shape} onChange={() => {}} />);
    expect(screen.getByText(/repeat count of at least 1 day/i)).toBeInTheDocument();
  });

  it('interval with no starting date never fires, and is warned about', () => {
    const shape = { kind: 'interval', everyNDays: 3 };
    expect(neverFires(shape)).toBe(true);
    render(<RecurrenceEditor value={shape} onChange={() => {}} />);
    expect(screen.getByText(/pick a starting date/i)).toBeInTheDocument();
  });
});

describe('RecurrenceEditor — choosing a kind lands on a shape that actually fires today (task-8 review, Important 1)', () => {
  const todayStr = () => new Date().toLocaleDateString('en-CA');

  it('defaults weekly to a day that fires today, not an empty set', async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(<RecurrenceEditor value={{ kind: 'daily' }} onChange={onChange} />);
    await user.selectOptions(screen.getByLabelText(/repeats/i), 'weekly');
    const emitted = onChange.mock.calls.at(-1)[0];
    expect(emitted.kind).toBe('weekly');
    expect(appliesOn(emitted, todayStr())).toBe(true);
  });

  it('defaults monthly to a date that fires today, not an empty set', async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(<RecurrenceEditor value={{ kind: 'daily' }} onChange={onChange} />);
    await user.selectOptions(screen.getByLabelText(/repeats/i), 'monthly');
    const emitted = onChange.mock.calls.at(-1)[0];
    expect(appliesOn(emitted, todayStr())).toBe(true);
  });

  it('defaults interval to every 1 day starting today, which fires today', async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(<RecurrenceEditor value={{ kind: 'daily' }} onChange={onChange} />);
    await user.selectOptions(screen.getByLabelText(/repeats/i), 'interval');
    const emitted = onChange.mock.calls.at(-1)[0];
    expect(appliesOn(emitted, todayStr())).toBe(true);
  });
});

// ADDITION beyond the brief (task-8 review round 2, Important 2): appliesOn
// reads `startDate` on EVERY kind, not just interval — the engine's own
// comment says so ("A startDate holds the task back on every kind, not just
// interval"). Before this fix, a kind change spread the outgoing `value`,
// so a `startDate` set while the kind was `interval` silently survived a
// switch to `daily`, with no visible field left to explain or clear it.
describe('RecurrenceEditor — a kind change prunes fields the new kind does not use (task-8 review, Important 2)', () => {
  it('switching from interval to daily drops the stale startDate, so the daily task is not silently held back', async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(<RecurrenceEditor value={{ kind: 'interval', everyNDays: 3, startDate: '2099-01-01' }} onChange={onChange} />);
    await user.selectOptions(screen.getByLabelText(/repeats/i), 'daily');
    const emitted = onChange.mock.calls.at(-1)[0];
    expect(emitted).toEqual({ kind: 'daily' });
    // Proof at the engine level, not just "the object looks right": the OLD
    // buggy shape ({kind:'daily', everyNDays:3, startDate:'2099-01-01'})
    // would fail this for 70+ years. The fixed shape fires immediately.
    expect(appliesOn(emitted, '2026-08-13')).toBe(true);
  });
});
