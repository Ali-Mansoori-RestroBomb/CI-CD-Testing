import { useEffect } from 'react';

/**
 * The chrome every action sheet shares — backdrop, dialog role, Esc, the
 * bottom-sheet-on-phone / centred-dialog-on-desktop split.
 *
 * Written once because five copies of modal chrome is five chances to forget the
 * Esc handler, and because a sheet that cannot be dismissed one-handed is
 * useless in a walk-in.
 */
export default function SheetShell({ title, subtitle, onClose, children }) {
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose?.(); };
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
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="fixed inset-x-0 bottom-0 z-50 max-h-[85vh] overflow-y-auto rounded-t-2xl bg-white p-4 shadow-xl
                   sm:inset-0 sm:m-auto sm:h-fit sm:max-w-sm sm:rounded-2xl"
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
