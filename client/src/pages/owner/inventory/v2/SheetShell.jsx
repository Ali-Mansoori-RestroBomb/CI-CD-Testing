import { useEffect, useRef } from 'react';

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'textarea:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

/**
 * The chrome every action sheet shares — backdrop, dialog role, Esc, focus
 * management, the bottom-sheet-on-phone / centred-dialog-on-desktop split.
 *
 * Written once because five copies of modal chrome is five chances to forget the
 * Esc handler, and because a sheet that cannot be dismissed one-handed is
 * useless in a walk-in.
 *
 * Focus management (no portal, no library — plain refs and a keydown
 * handler): on mount, remember whatever had focus and move focus onto the
 * dialog's first focusable child (or the dialog itself if it has none); Tab
 * and Shift+Tab are trapped at the dialog's boundary so they wrap instead of
 * escaping into the row list behind it; on unmount, focus returns to
 * whatever had it before the dialog opened — normally the row button the
 * operator just tapped.
 */
export default function SheetShell({ title, subtitle, onClose, wide = false, children }) {
  const dialogRef = useRef(null);
  const previouslyFocusedRef = useRef(null);

  useEffect(() => {
    previouslyFocusedRef.current = document.activeElement;

    const focusables = dialogRef.current?.querySelectorAll(FOCUSABLE_SELECTOR);
    if (focusables && focusables.length > 0) {
      focusables[0].focus();
    } else {
      dialogRef.current?.focus();
    }

    return () => {
      const prev = previouslyFocusedRef.current;
      if (prev && typeof prev.focus === 'function' && document.contains(prev)) {
        prev.focus();
      }
    };
    // Only on mount/unmount — a re-render while the sheet stays open (e.g. a
    // prop changing) must not steal focus back off whatever the operator is
    // doing inside it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') {
        onClose?.();
        return;
      }
      if (e.key === 'Tab' && dialogRef.current) {
        const focusables = Array.from(dialogRef.current.querySelectorAll(FOCUSABLE_SELECTOR));
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement;
        if (e.shiftKey && active === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && active === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <>
      <div
        data-testid="sheet-backdrop"
        onClick={onClose}
        className="fixed inset-0 z-40 bg-black/40"
      />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className={`fixed inset-x-0 bottom-0 z-50 max-h-[85vh] overflow-y-auto rounded-t-2xl bg-white p-4 shadow-xl
                   sm:inset-0 sm:m-auto sm:h-fit ${wide ? 'sm:max-w-2xl' : 'sm:max-w-sm'} sm:rounded-2xl`}
      >
        <div className="mb-3">
          <h2 className="text-base font-semibold text-slate-900">{title}</h2>
          {subtitle && <p className="mt-0.5 text-xs text-slate-500">{subtitle}</p>}
        </div>
        {children}
      </div>
    </>
  );
}
