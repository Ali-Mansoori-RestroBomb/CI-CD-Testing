/**
 * A register row.
 *
 * Assertions:
 *   1. Shows what it should be, and takes a count
 *   2. Green shows NO reason control — the legacy nag is gone
 *   3. Amber and red show the reason control
 *   4. The reason list is the register vocabulary, not the waste one
 *   5. The band is rendered as given, not recomputed
 *   6. Typing saves once, debounced, not once per keystroke
 *   7. A cleared count saves null; a typed zero saves 0 — they are not the same fact
 *   8. No emoji
 *   9. `readOnly` disables both controls; their absence leaves them enabled
 *      (Finding 10, whole-slice review)
 *  10. A slow save response landing while the count input is still focused
 *      does not clobber what the operator is mid-typing; the sync still
 *      happens once the field is not focused (Finding 11, whole-slice review)
 *
 * Fixture note (task-10-report.md has the full account): the brief's original
 * green/amber/red fixtures used a `variancePercent` consistent with the band
 * (e.g. band:'amber' paired with variancePercent:4, which is >= AMBER_AT).
 * A component that ignored `row.band` entirely and instead re-derived the
 * band from `variancePercent` using the same 3/5 thresholds as
 * `variance.js` would pass those three tests too — exactly the "looks like
 * it proves the hard thing and doesn't" trap this slice keeps hitting. The
 * whole point of this row (per the brief and `variance.js`) is that the
 * client NEVER re-derives the band; it trusts `row.band`. So the fixtures
 * below deliberately set `variancePercent` to a value that DISAGREES with
 * what re-deriving from the percentage would produce, and one of them uses
 * the real `variancePercent: null` edge case from `bandFor()` (zero
 * theoretical usage) where no percent-based re-derivation is even possible.
 * A server would never actually emit the disagreeing green/amber
 * combinations below — they exist purely to catch a client-side recompute.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import RegisterRow from '../RegisterRow.jsx';

const base = {
  ingredientId: 'i3', name: 'Paneer', unit: 'kg', location: 'walk-in',
  opening: 12, purchases: 0, theoretical: 7.5, expected: 4.5,
  counted: null, variance: null, variancePercent: null, band: null,
  varianceReason: null, varianceNote: null,
};

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('RegisterRow', () => {
  it('is a BLIND count — the expected figure is hidden until one is saved', () => {
    // Showing "should be 4.5 kg" beside an empty box hands over the answer, and
    // the count starts measuring the screen instead of the shelf.
    render(<RegisterRow row={base} onSave={vi.fn()} />);
    expect(screen.queryByText(/should be/i)).not.toBeInTheDocument();
    expect(screen.getByLabelText(/counted/i)).toBeInTheDocument();
  });

  it('reveals what it should have been once a count is saved', () => {
    // Keyed off the SAVED value, not the input — the comparison lands after the
    // count is committed, not while it is being typed.
    render(<RegisterRow row={{ ...base, counted: 4.5, variance: 0, variancePercent: 0, band: 'green' }} onSave={vi.fn()} />);
    expect(screen.getByText(/should be 4.5 kg/i)).toBeInTheDocument();
  });

  it('a green row shows no reason control at all', () => {
    // variancePercent (9) would read "red" under AMBER_AT/RED_AT (3/5) if the
    // component re-derived the band itself — a server would never actually
    // pair 'green' with a 9% variance. Only trusting row.band hides the
    // reason control here; re-deriving from the percentage would show it.
    render(<RegisterRow row={{ ...base, counted: 4.2, variance: 0.3, variancePercent: 9, band: 'green' }} onSave={vi.fn()} />);
    expect(screen.queryByLabelText(/reason/i)).not.toBeInTheDocument();
  });

  it('an amber row asks for a reason', () => {
    // variancePercent (1) is below AMBER_AT (3) — a percent-threshold
    // re-derivation would call this 'green' and hide the control. Only
    // trusting row.band shows it.
    render(<RegisterRow row={{ ...base, counted: 4.2, variance: 0.3, variancePercent: 1, band: 'amber' }} onSave={vi.fn()} />);
    expect(screen.getByLabelText(/reason/i)).toBeInTheDocument();
  });

  it('a red row asks for a reason', () => {
    // The real bandFor() edge case: theoretical usage of zero makes
    // variancePercent null (division is undefined), and the band falls back
    // to the variance's magnitude alone (see variance.js). No
    // percent-threshold re-derivation is even possible here — the only way
    // to get this right is to read row.band.
    render(<RegisterRow row={{ ...base, counted: 3, variance: 4.5, variancePercent: null, band: 'red' }} onSave={vi.fn()} />);
    expect(screen.getByLabelText(/reason/i)).toBeInTheDocument();
  });

  it('offers the register vocabulary, not the Log-waste one', () => {
    render(<RegisterRow row={{ ...base, counted: 3, variance: 1.5, variancePercent: 20, band: 'red' }} onSave={vi.fn()} />);
    const values = Array.from(screen.getByLabelText(/reason/i).querySelectorAll('option'))
      .map((o) => o.value).filter(Boolean);
    expect(values).toEqual([
      'wastage', 'theft', 'spillage', 'measurement_error',
      'unrecorded_usage', 'received_unlogged', 'other',
    ]);
    expect(values).not.toContain('cooking_error');
    expect(values).not.toContain('over_portion');
  });

  it('renders the band the server gave, and the percentage with it', () => {
    // expected (4.5) and variance (1.5) would recompute to ~33.3%, not 20% —
    // the mismatch is deliberate, so a component that recomputed the display
    // percentage instead of showing row.variancePercent verbatim would fail.
    render(<RegisterRow row={{ ...base, counted: 3, variance: 1.5, variancePercent: 20, band: 'red' }} onSave={vi.fn()} />);
    const chip = screen.getByTestId('band-i3');
    expect(chip).toHaveAttribute('data-band', 'red');
    expect(chip).toHaveTextContent('20');
  });

  it('saves once after typing settles, not once per keystroke', () => {
    const onSave = vi.fn();
    render(<RegisterRow row={base} onSave={onSave} />);
    const input = screen.getByLabelText(/counted/i);

    fireEvent.change(input, { target: { value: '4' } });
    fireEvent.change(input, { target: { value: '4.' } });
    fireEvent.change(input, { target: { value: '4.2' } });
    expect(onSave).not.toHaveBeenCalled();

    act(() => { vi.advanceTimersByTime(700); });

    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledWith({ ingredientId: 'i3', counted: 4.2 });
  });

  it('a cleared input saves null, not zero', () => {
    const onSave = vi.fn();
    render(<RegisterRow row={{ ...base, counted: 4 }} onSave={onSave} />);
    fireEvent.change(screen.getByLabelText(/counted/i), { target: { value: '' } });
    act(() => { vi.advanceTimersByTime(700); });
    expect(onSave).toHaveBeenCalledWith({ ingredientId: 'i3', counted: null });
  });

  it('a typed zero saves 0, not null', () => {
    // Companion to the test above: `Number(next) || null` would map "0" to
    // null too (Number('0') is falsy), which is wrong — a counted 0 (shelf
    // is empty) is a real, meaningful fact, not "not counted". Only an
    // explicit empty-string check gets both cases right.
    const onSave = vi.fn();
    render(<RegisterRow row={{ ...base, counted: 4 }} onSave={onSave} />);
    fireEvent.change(screen.getByLabelText(/counted/i), { target: { value: '0' } });
    act(() => { vi.advanceTimersByTime(700); });
    expect(onSave).toHaveBeenCalledWith({ ingredientId: 'i3', counted: 0 });
  });

  it('choosing a reason saves immediately — it is a decision, not typing', () => {
    const onSave = vi.fn();
    render(<RegisterRow row={{ ...base, counted: 3, variance: 1.5, variancePercent: 20, band: 'red' }} onSave={onSave} />);
    fireEvent.change(screen.getByLabelText(/reason/i), { target: { value: 'theft' } });
    expect(onSave).toHaveBeenCalledWith({ ingredientId: 'i3', varianceReason: 'theft' });
  });

  it('renders no emoji', () => {
    const { container } = render(
      <RegisterRow row={{ ...base, counted: 3, variance: 1.5, variancePercent: 20, band: 'red' }} onSave={vi.fn()} />,
    );
    expect(container.textContent).not.toMatch(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u);
  });

  it('readOnly disables the count input', () => {
    render(<RegisterRow row={base} onSave={vi.fn()} readOnly />);
    expect(screen.getByLabelText(/counted/i)).toBeDisabled();
  });

  it('readOnly disables the reason select too', () => {
    render(
      <RegisterRow
        row={{ ...base, counted: 3, variance: 1.5, variancePercent: 20, band: 'red' }}
        onSave={vi.fn()}
        readOnly
      />,
    );
    expect(screen.getByLabelText(/reason/i)).toBeDisabled();
  });

  it('without readOnly, both controls stay enabled', () => {
    render(
      <RegisterRow
        row={{ ...base, counted: 3, variance: 1.5, variancePercent: 20, band: 'red' }}
        onSave={vi.fn()}
      />,
    );
    expect(screen.getByLabelText(/counted/i)).not.toBeDisabled();
    expect(screen.getByLabelText(/reason/i)).not.toBeDisabled();
  });

  it('a slow save response landing while the input is still focused does not clobber what is being typed', () => {
    // Finding 11, whole-slice review: typing "4" then pausing longer than the
    // debounce fires a save for "4"; if the operator resumes typing toward
    // "4.2" before the parent re-renders with the server's echoed-back "4",
    // a sync effect that always trusts row.counted would snap the box back
    // to "4" and eat the ".2" typed since.
    const onSave = vi.fn();
    const { rerender } = render(<RegisterRow row={{ ...base, counted: null }} onSave={onSave} />);
    const input = screen.getByLabelText(/counted/i);

    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: '4' } });
    act(() => { vi.advanceTimersByTime(700); });
    expect(onSave).toHaveBeenCalledWith({ ingredientId: 'i3', counted: 4 });

    // Keep typing before the parent's reload (echoing the just-saved "4")
    // has landed.
    fireEvent.change(input, { target: { value: '4.2' } });
    rerender(<RegisterRow row={{ ...base, counted: 4 }} onSave={onSave} />);

    expect(input.value).toBe('4.2');
  });

  it('still syncs from a fresh row.counted once the input is not focused — the guard only applies while typing', () => {
    // Discriminates against an implementation that just deletes the sync
    // effect entirely: that would also pass the test above, but would break
    // the legitimate case of a submit/reopen reload updating an UNFOCUSED row.
    const onSave = vi.fn();
    const { rerender } = render(<RegisterRow row={{ ...base, counted: 4 }} onSave={onSave} />);
    const input = screen.getByLabelText(/counted/i);
    expect(input.value).toBe('4');

    rerender(<RegisterRow row={{ ...base, counted: null }} onSave={onSave} />);
    expect(input.value).toBe('');
  });

  it('calls onEnter with its ingredient id when Enter is pressed in the count box', async () => {
    // userEvent's internal waits don't tick vitest's fake timers, so use real
    // ones for this test — Enter fires onEnter synchronously and doesn't
    // depend on the debounced save.
    vi.useRealTimers();
    const user = userEvent.setup();
    const onEnter = vi.fn();
    render(<ul><RegisterRow row={{ ...base, counted: null }} onSave={vi.fn()} onEnter={onEnter} /></ul>);
    const input = screen.getByLabelText(new RegExp(`Counted ${base.name}`));
    await user.type(input, '4{Enter}');
    expect(onEnter).toHaveBeenCalledWith(base.ingredientId);
  });

  it('shows "Not explained" for a system-recorded reason instead of a picker', () => {
    render(<ul><RegisterRow row={{ ...base, counted: 1, band: 'red', variance: 3, variancePercent: 30, varianceReason: 'not_explained' }} readOnly /></ul>);
    expect(screen.getByText('Not explained')).toBeInTheDocument();
    expect(screen.queryByRole('combobox')).toBeNull();
  });

  it('an uncounted row has no "Not counted yet" line — the empty box says it', () => {
    render(<ul><RegisterRow row={{ ...base, counted: null }} onSave={vi.fn()} /></ul>);
    expect(screen.queryByText('Not counted yet')).toBeNull();
  });

  it('I4: a count typed just before the row unmounts is saved, not dropped', () => {
    // Filters, search and jump-to-reason unmount rows; a pending debounced
    // save used to be cancelled with them, losing the count.
    const onSave = vi.fn();
    const { unmount } = render(<ul><RegisterRow row={base} onSave={onSave} /></ul>);
    fireEvent.change(screen.getByLabelText(/counted/i), { target: { value: '3.5' } });
    act(() => { vi.advanceTimersByTime(200); });
    expect(onSave).not.toHaveBeenCalled();
    unmount();
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledWith({ ingredientId: 'i3', counted: 3.5 });
    act(() => { vi.advanceTimersByTime(1000); });
    expect(onSave).toHaveBeenCalledTimes(1);
  });

  it('I4: Enter saves the count at once, and only once', () => {
    const onSave = vi.fn();
    const onEnter = vi.fn();
    render(<ul><RegisterRow row={base} onSave={onSave} onEnter={onEnter} /></ul>);
    const input = screen.getByLabelText(/counted/i);
    fireEvent.change(input, { target: { value: '2' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSave).toHaveBeenCalledWith({ ingredientId: 'i3', counted: 2 });
    expect(onEnter).toHaveBeenCalledWith('i3');
    act(() => { vi.advanceTimersByTime(1000); });
    expect(onSave).toHaveBeenCalledTimes(1);
  });

  it('I4: unmounting with nothing typed saves nothing', () => {
    const onSave = vi.fn();
    const { unmount } = render(<ul><RegisterRow row={base} onSave={onSave} /></ul>);
    unmount();
    expect(onSave).not.toHaveBeenCalled();
  });
});
