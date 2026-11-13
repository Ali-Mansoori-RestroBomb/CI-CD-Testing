import { useState } from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import CategoryEditor from '../CategoryEditor.jsx';
import { MAX_CATEGORIES } from '../../../config/opsCategories.js';

// Deliberately NOT alphabetical (Zebra before Alpha) — "A reorder test whose
// fixture is already in alphabetical order proves nothing" (task-5 brief).
// If CategoryEditor ever grew a `.sort((a,b) => a.label.localeCompare(b.label))`
// bug, these two would flip on render and every test below that depends on
// row order (disabled-boundary buttons, the reorder swap itself) would catch
// it — a fixture already in alpha order would not.
const TWO_SECTIONS = [
  { key: 'zebra', label: 'Zebra day', order: 0 },
  { key: 'alpha', label: 'Alpha prep', order: 1 },
];

// Review round 2, Important 2: TWO_SECTIONS above has array position already
// equal to `order` (zebra@0/0, alpha@1/1) — deleting the `.sort` in
// CategoryEditor's own render left every existing test green, because
// nothing anywhere fed it an array whose position DISAGREED with its own
// `order`. This fixture makes all three candidate orderings different from
// each other, so no accidental coincidence can make a wrong implementation
// pass: array position (Bravo, Charlie, Alpha), alphabetical (Alpha, Bravo,
// Charlie), and the correct one — sorted by `order` — (Charlie, Alpha,
// Bravo) are three different sequences.
const SHUFFLED_SECTIONS = [
  { key: 'b', label: 'Bravo', order: 2 },
  { key: 'c', label: 'Charlie', order: 0 },
  { key: 'a', label: 'Alpha', order: 1 },
];

describe('CategoryEditor', () => {
  it('renders each category with its current label, in `order`, not alphabetically', () => {
    render(<CategoryEditor value={TWO_SECTIONS} onChange={() => {}} />);
    const inputs = screen.getAllByLabelText(/section \d+ name/i);
    expect(inputs.map((i) => i.value)).toEqual(['Zebra day', 'Alpha prep']);
  });

  // Review round 2, Minor 5: up to MAX_CATEGORIES rows all had the input
  // labelled just "Section name" — identical across every row, unlike the
  // delete/move controls which already name their own row. Positional, not
  // by the row's own current label (a field named after the very value it
  // edits would rename itself mid-keystroke).
  it('gives each section-name input its own distinct accessible name', () => {
    render(<CategoryEditor value={TWO_SECTIONS} onChange={() => {}} />);
    expect(screen.getByLabelText('Section 1 name')).toHaveValue('Zebra day');
    expect(screen.getByLabelText('Section 2 name')).toHaveValue('Alpha prep');
  });

  it('each section has a Due by time input; setting it emits dueBy and keeps the key', () => {
    const onChange = vi.fn();
    render(<CategoryEditor value={TWO_SECTIONS} onChange={onChange} />);
    const due = screen.getByLabelText('Section 2 due by');
    expect(due).toHaveValue('');
    fireEvent.change(due, { target: { value: '10:00' } });
    expect(onChange).toHaveBeenCalledWith([
      expect.objectContaining({ key: 'zebra', order: 0 }),
      expect.objectContaining({ key: 'alpha', label: 'Alpha prep', order: 1, dueBy: '10:00' }),
    ]);
  });

  it('shows an existing dueBy and a blank clears it to an empty string', () => {
    const onChange = vi.fn();
    render(<CategoryEditor value={[{ ...TWO_SECTIONS[0], dueBy: '09:30' }, TWO_SECTIONS[1]]} onChange={onChange} />);
    const due = screen.getByLabelText('Section 1 due by');
    expect(due).toHaveValue('09:30');
    fireEvent.change(due, { target: { value: '' } });
    expect(onChange.mock.calls[0][0][0]).toEqual(expect.objectContaining({ key: 'zebra', dueBy: '' }));
  });

  it('Add section appends one with a generated key distinct from existing keys', async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(<CategoryEditor value={TWO_SECTIONS} onChange={onChange} />);
    await user.click(screen.getByRole('button', { name: /^add section$/i }));
    expect(onChange).toHaveBeenCalledTimes(1);
    const emitted = onChange.mock.calls[0][0];
    expect(emitted).toHaveLength(3);
    expect(emitted[0]).toEqual(expect.objectContaining({ key: 'zebra', order: 0 }));
    expect(emitted[1]).toEqual(expect.objectContaining({ key: 'alpha', order: 1 }));
    const added = emitted[2];
    expect(added.label).toBe('New section');
    expect(added.order).toBe(2);
    expect(['zebra', 'alpha']).not.toContain(added.key);
  });

  // THE LANDMINE this whole task is about: renaming must never touch `key`.
  // Two sections, not one — with a single-section fixture, "send the list
  // unchanged" and "send the list with keys intact" are the same assertion
  // by construction (see OpsBuilder.test.jsx's own precedent for `_id`).
  it('renaming a section emits the whole list with every key unchanged', () => {
    const onChange = vi.fn();
    render(<CategoryEditor value={TWO_SECTIONS} onChange={onChange} />);
    const input = screen.getByDisplayValue('Alpha prep');
    fireEvent.change(input, { target: { value: 'Prep work' } });
    expect(onChange).toHaveBeenCalledWith([
      expect.objectContaining({ key: 'zebra', label: 'Zebra day', order: 0 }),
      expect.objectContaining({ key: 'alpha', label: 'Prep work', order: 1 }),
    ]);
  });

  it('moving a section down swaps it past its neighbour and recomputes order for both', async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(<CategoryEditor value={TWO_SECTIONS} onChange={onChange} />);
    await user.click(screen.getByRole('button', { name: /move zebra day section down/i }));
    expect(onChange).toHaveBeenCalledWith([
      expect.objectContaining({ key: 'alpha', label: 'Alpha prep', order: 0 }),
      expect.objectContaining({ key: 'zebra', label: 'Zebra day', order: 1 }),
    ]);
  });

  it('moving a section up swaps it before its neighbour', async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(<CategoryEditor value={TWO_SECTIONS} onChange={onChange} />);
    await user.click(screen.getByRole('button', { name: /move alpha prep section up/i }));
    expect(onChange).toHaveBeenCalledWith([
      expect.objectContaining({ key: 'alpha', label: 'Alpha prep', order: 0 }),
      expect.objectContaining({ key: 'zebra', label: 'Zebra day', order: 1 }),
    ]);
  });

  it('reorder buttons are keyboard-reachable and disabled only at the boundary they cannot cross', () => {
    render(<CategoryEditor value={TWO_SECTIONS} onChange={() => {}} />);
    expect(screen.getByRole('button', { name: /move zebra day section up/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /move alpha prep section down/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /move zebra day section down/i })).toBeEnabled();
    expect(screen.getByRole('button', { name: /move alpha prep section up/i })).toBeEnabled();
  });

  it('deletes an empty section, emitting the list without it', async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(<CategoryEditor value={TWO_SECTIONS} onChange={onChange} taskCounts={{}} />);
    await user.click(screen.getByRole('button', { name: /delete alpha prep section/i }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith([
      expect.objectContaining({ key: 'zebra', label: 'Zebra day', order: 0 }),
    ]);
  });

  // "The refuse-delete-with-tasks case must assert the count and the section
  // name, not just that something was refused — and its fixture must make
  // orphan count and total task count different numbers, or a wrong-count
  // implementation passes." (task-5 brief.) zebra has 2, alpha has 3 — total
  // across the process is 5, and neither equals 2. A `taskCounts` bug that
  // reported the process total, or the OTHER section's count, would fail
  // this rather than pass it by coincidence.
  it('refuses to delete a section that still has tasks, naming the count and the section', async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(<CategoryEditor
      value={TWO_SECTIONS}
      onChange={onChange}
      taskCounts={{ zebra: 2, alpha: 3 }}
    />);
    await user.click(screen.getByRole('button', { name: /delete zebra day section/i }));
    expect(onChange).not.toHaveBeenCalled();
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('2 tasks');
    expect(alert).toHaveTextContent('Zebra day');
    // Neither the OTHER section's count nor the process total leaked in.
    expect(alert).not.toHaveTextContent('3 task');
    expect(alert).not.toHaveTextContent('5 task');
  });

  it('the singular count reads "1 task", not "1 tasks"', async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(<CategoryEditor value={TWO_SECTIONS} onChange={onChange} taskCounts={{ alpha: 1 }} />);
    await user.click(screen.getByRole('button', { name: /delete alpha prep section/i }));
    expect(onChange).not.toHaveBeenCalled();
    expect(await screen.findByRole('alert')).toHaveTextContent('1 task in the "Alpha prep" section');
  });

  it('a section that is refused for deletion can still be deleted once its tasks are gone', async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    const { rerender } = render(<CategoryEditor
      value={TWO_SECTIONS}
      onChange={onChange}
      taskCounts={{ alpha: 1 }}
    />);
    await user.click(screen.getByRole('button', { name: /delete alpha prep section/i }));
    expect(onChange).not.toHaveBeenCalled();
    rerender(<CategoryEditor value={TWO_SECTIONS} onChange={onChange} taskCounts={{}} />);
    await user.click(screen.getByRole('button', { name: /delete alpha prep section/i }));
    expect(onChange).toHaveBeenCalledWith([
      expect.objectContaining({ key: 'zebra' }),
    ]);
  });

  // Review round 2, Minor 3: the refusal used to be stored as a finished
  // string, so it stayed on screen until the owner touched THIS editor
  // again — even after the actual problem (the offending tasks) was already
  // gone. This is the case that test doesn't cover: no click in
  // CategoryEditor at all, just `taskCounts` changing under it, the way it
  // genuinely would when OpsBuilder recomputes it from the live task list.
  it('clears the refusal banner reactively once the offending tasks are gone, with no further click here', async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    const { rerender } = render(<CategoryEditor value={TWO_SECTIONS} onChange={onChange} taskCounts={{ alpha: 1 }} />);
    await user.click(screen.getByRole('button', { name: /delete alpha prep section/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent('1 task in the "Alpha prep" section');
    rerender(<CategoryEditor value={TWO_SECTIONS} onChange={onChange} taskCounts={{}} />);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  // Review round 2, Minor 6: "be consistent" — this component already
  // mirrors two of the server's five refusals locally (orphan count, the
  // MAX_CATEGORIES cap); leaving "at least one section" server-only was an
  // omission, not a choice.
  it('refuses to delete the last remaining section, mirroring the server rule locally', async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    const ONE_SECTION = [{ key: 'only', label: 'Only section', order: 0 }];
    render(<CategoryEditor value={ONE_SECTION} onChange={onChange} taskCounts={{}} />);
    await user.click(screen.getByRole('button', { name: /delete only section section/i }));
    expect(onChange).not.toHaveBeenCalled();
    expect(await screen.findByRole('alert')).toHaveTextContent('A process needs at least one section.');
  });

  // Review round 2, Minor 4: moving a row onto the boundary its own
  // direction points at disables the very button that had focus — a
  // disabled control cannot hold it, so the browser drops focus to <body>.
  // Needs a REAL controlled round trip (unlike most tests here, which only
  // ever assert on the `onChange` call) — the disabled state is only
  // observable once the parent actually re-renders the row in its new
  // position, so this wraps CategoryEditor the way OpsBuilder really does.
  function ControlledWrapper({ initial }) {
    const [value, setValue] = useState(initial);
    return <CategoryEditor value={value} onChange={setValue} />;
  }

  it('moves focus to the still-enabled sibling control when a reorder lands the clicked button on the boundary', async () => {
    const THREE_SECTIONS = [
      { key: 'a', label: 'Alpha', order: 0 },
      { key: 'b', label: 'Bravo', order: 1 },
      { key: 'c', label: 'Charlie', order: 2 },
    ];
    const user = userEvent.setup();
    render(<ControlledWrapper initial={THREE_SECTIONS} />);
    // Bravo is second-to-last today; moving it down lands it LAST, which
    // disables its OWN Move-down button — the one that currently has focus.
    const bravoDown = screen.getByRole('button', { name: /move bravo section down/i });
    bravoDown.focus();
    await user.click(bravoDown);
    // Bravo is now last (Alpha, Charlie, Bravo) — its Move-up is the sibling
    // control, guaranteed enabled, and where focus should have landed.
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /move bravo section up/i })).toHaveFocus();
    });
  });

  it('the Add control disappears once the process is already at MAX_CATEGORIES', () => {
    const many = Array.from({ length: MAX_CATEGORIES }, (_, i) => ({
      key: `s${i}`, label: `Section ${i}`, order: i,
    }));
    render(<CategoryEditor value={many} onChange={() => {}} />);
    expect(screen.queryByRole('button', { name: /add section/i })).toBeNull();
  });

  // FINAL REVIEW, finding 5: the Add control used to just vanish at the cap
  // with nothing telling the owner why, or that 12 is a deliberate soft cap
  // (the spec's own words) rather than the screen being broken. This pins
  // that a message actually takes its place.
  it('explains the cap with a message once the Add control disappears', () => {
    const many = Array.from({ length: MAX_CATEGORIES }, (_, i) => ({
      key: `s${i}`, label: `Section ${i}`, order: i,
    }));
    render(<CategoryEditor value={many} onChange={() => {}} />);
    expect(screen.getByText(new RegExp(`at most ${MAX_CATEGORIES} sections`, 'i'))).toBeInTheDocument();
  });

  it('says nothing about the cap while still below it', () => {
    const many = Array.from({ length: MAX_CATEGORIES - 1 }, (_, i) => ({
      key: `s${i}`, label: `Section ${i}`, order: i,
    }));
    render(<CategoryEditor value={many} onChange={() => {}} />);
    expect(screen.queryByText(new RegExp(`at most ${MAX_CATEGORIES} sections`, 'i'))).toBeNull();
  });

  it('the Add control is still offered one section below the cap', () => {
    const many = Array.from({ length: MAX_CATEGORIES - 1 }, (_, i) => ({
      key: `s${i}`, label: `Section ${i}`, order: i,
    }));
    render(<CategoryEditor value={many} onChange={() => {}} />);
    expect(screen.getByRole('button', { name: /^add section$/i })).toBeInTheDocument();
  });
});

// Review round 2, Important 2: nothing pinned CategoryEditor's own `.sort`
// of its `value` prop — see SHUFFLED_SECTIONS above for why TWO_SECTIONS
// couldn't catch this.
describe('CategoryEditor — order vs array position (review round 2, Important 2)', () => {
  it('renders sections sorted by `order`, even when the array itself is not already in that order', () => {
    render(<CategoryEditor value={SHUFFLED_SECTIONS} onChange={() => {}} />);
    const inputs = screen.getAllByLabelText(/section \d+ name/i);
    expect(inputs.map((i) => i.value)).toEqual(['Charlie', 'Alpha', 'Bravo']);
  });

  it('places the boundary (disabled) reorder buttons on the `order`-first and `order`-last rows, not the array-first and array-last ones', () => {
    render(<CategoryEditor value={SHUFFLED_SECTIONS} onChange={() => {}} />);
    // Charlie (order 0) is displayed first — its Move-up is the one that
    // should be disabled, not Bravo's (array position 0, order 2).
    expect(screen.getByRole('button', { name: /move charlie section up/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /move bravo section down/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /move bravo section up/i })).toBeEnabled();
    expect(screen.getByRole('button', { name: /move charlie section down/i })).toBeEnabled();
  });
});
