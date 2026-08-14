import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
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

describe('CategoryEditor', () => {
  it('renders each category with its current label, in `order`, not alphabetically', () => {
    render(<CategoryEditor value={TWO_SECTIONS} onChange={() => {}} />);
    const inputs = screen.getAllByLabelText(/section name/i);
    expect(inputs.map((i) => i.value)).toEqual(['Zebra day', 'Alpha prep']);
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

  it('the Add control disappears once the process is already at MAX_CATEGORIES', () => {
    const many = Array.from({ length: MAX_CATEGORIES }, (_, i) => ({
      key: `s${i}`, label: `Section ${i}`, order: i,
    }));
    render(<CategoryEditor value={many} onChange={() => {}} />);
    expect(screen.queryByRole('button', { name: /add section/i })).toBeNull();
  });

  it('the Add control is still offered one section below the cap', () => {
    const many = Array.from({ length: MAX_CATEGORIES - 1 }, (_, i) => ({
      key: `s${i}`, label: `Section ${i}`, order: i,
    }));
    render(<CategoryEditor value={many} onChange={() => {}} />);
    expect(screen.getByRole('button', { name: /^add section$/i })).toBeInTheDocument();
  });
});
