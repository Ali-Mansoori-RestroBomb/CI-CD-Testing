/**
 * SheetShell — the modal chrome shared by every action sheet (Finding B
 * follow-up on Task 9's review). Tested standalone, not through
 * StockRowSheet, because StockRowSheet statically imports the five action
 * sheets Tasks 10-12 haven't built yet, which fails module resolution for
 * the whole file before any test body runs. SheetShell has no such
 * dependency, so this file can actually execute today.
 *
 * Assertions:
 *   1. Focus moves into the dialog (onto its first focusable child) when it opens
 *   2. Focus returns to the element that had it before the dialog opened, on close
 *   3. Tab from the last focusable element wraps to the first; Shift+Tab from the
 *      first wraps to the last — the trap that keeps Tab from escaping into the
 *      row list behind the dialog
 *   4. Existing chrome still works: dialog role, Esc closes, backdrop click closes
 */

import { describe, it, expect, vi } from 'vitest';
import { useState } from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import SheetShell from '../SheetShell.jsx';

/** Mirrors the real open/close flow: a trigger button mounts/unmounts the sheet. */
function Harness({ onClose: onCloseProp } = {}) {
  const [open, setOpen] = useState(false);
  const handleClose = () => {
    setOpen(false);
    onCloseProp?.();
  };
  return (
    <div>
      <button data-testid="trigger" onClick={() => setOpen(true)}>
        Open
      </button>
      {open && (
        <SheetShell title="Paneer" onClose={handleClose}>
          <button data-testid="first-action">First action</button>
          <button data-testid="second-action">Second action</button>
        </SheetShell>
      )}
    </div>
  );
}

describe('SheetShell focus management', () => {
  it('moves focus into the dialog, onto its first focusable child, when it opens', () => {
    render(<Harness />);
    const trigger = screen.getByTestId('trigger');
    trigger.focus();
    expect(document.activeElement).toBe(trigger);

    fireEvent.click(trigger);

    expect(document.activeElement).toBe(screen.getByTestId('first-action'));
  });

  it('restores focus to the element that opened it, once it closes', () => {
    render(<Harness />);
    const trigger = screen.getByTestId('trigger');
    trigger.focus();
    fireEvent.click(trigger);
    expect(document.activeElement).toBe(screen.getByTestId('first-action'));

    fireEvent.click(screen.getByTestId('sheet-backdrop'));

    expect(document.activeElement).toBe(trigger);
  });

  it('restores focus to the trigger on Escape too, not only a backdrop click', () => {
    render(<Harness />);
    const trigger = screen.getByTestId('trigger');
    trigger.focus();
    fireEvent.click(trigger);

    fireEvent.keyDown(document, { key: 'Escape' });

    expect(document.activeElement).toBe(trigger);
  });

  it('wraps Tab from the last focusable element back to the first', () => {
    render(<Harness />);
    const trigger = screen.getByTestId('trigger');
    trigger.focus();
    fireEvent.click(trigger);

    const first = screen.getByTestId('first-action');
    const second = screen.getByTestId('second-action');
    second.focus();
    expect(document.activeElement).toBe(second);

    fireEvent.keyDown(document, { key: 'Tab' });

    expect(document.activeElement).toBe(first);
  });

  it('wraps Shift+Tab from the first focusable element back to the last', () => {
    render(<Harness />);
    const trigger = screen.getByTestId('trigger');
    trigger.focus();
    fireEvent.click(trigger);

    const first = screen.getByTestId('first-action');
    const second = screen.getByTestId('second-action');
    expect(document.activeElement).toBe(first);

    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });

    expect(document.activeElement).toBe(second);
  });

  it('does not intercept Tab between two middle focusable elements', () => {
    // A trap that only guards the boundary (first/last) must leave ordinary,
    // non-boundary Tab presses alone so the browser's native focus order
    // still works for everything in between.
    function ThreeButtonHarness() {
      const [open, setOpen] = useState(false);
      return (
        <div>
          <button data-testid="trigger" onClick={() => setOpen(true)}>Open</button>
          {open && (
            <SheetShell title="Paneer" onClose={() => setOpen(false)}>
              <button data-testid="a">A</button>
              <button data-testid="b">B</button>
              <button data-testid="c">C</button>
            </SheetShell>
          )}
        </div>
      );
    }
    render(<ThreeButtonHarness />);
    fireEvent.click(screen.getByTestId('trigger'));

    const b = screen.getByTestId('b');
    b.focus();

    // Dispatch manually (rather than via fireEvent's return value, whose
    // true/false-means-not-prevented semantics are easy to misread) so the
    // assertion is unambiguous: the trap must not call preventDefault for a
    // Tab press that isn't at the dialog's boundary — the browser, not this
    // handler, is responsible for moving focus from B onward.
    const event = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    const preventDefaultSpy = vi.spyOn(event, 'preventDefault');
    document.dispatchEvent(event);

    expect(preventDefaultSpy).not.toHaveBeenCalled();
  });

  it('has role dialog, closes on Escape, and closes on a backdrop click', () => {
    const onClose = vi.fn();
    render(
      <SheetShell title="Paneer" onClose={onClose}>
        <button data-testid="only-action">Only action</button>
      </SheetShell>,
    );

    expect(screen.getByRole('dialog')).toHaveTextContent('Paneer');

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId('sheet-backdrop'));
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
