import { useEffect, useMemo, useState } from 'react';
import { loadCustom, saveCustom, resetCustom, effectiveLetter, conflictFor } from '../../utils/shortcuts.js';

function Kbd({ children }) {
  return (
    <kbd className="inline-flex min-w-[18px] items-center justify-center rounded border border-gray-200 bg-gray-50 px-1.5 py-0.5 text-[11px] font-semibold text-gray-600">
      {children}
    </kbd>
  );
}

/**
 * Keyboard-shortcuts help + editor. Lists every page in the user's sidebar with its `g`+letter
 * chord; each is settable / clearable, with conflict detection, plus reset-to-defaults.
 * @param groups  sidebar groups [{ section, links:[{ to, label }] }]
 * @param userId  for the per-user localStorage map
 * @param onChange bump the parent so hints + the live chord map refresh
 */
export default function ShortcutsPanel({ open, onClose, groups, userId, onChange }) {
  const [custom, setCustom] = useState({});
  const [capturing, setCapturing] = useState(null); // route currently being (re)bound
  const [warning, setWarning] = useState('');

  const routes = useMemo(() => groups.flatMap((g) => g.links.map((l) => l.to)), [groups]);
  const labelFor = (route) => groups.flatMap((g) => g.links).find((l) => l.to === route)?.label || route;

  useEffect(() => {
    if (open) { setCustom(loadCustom(userId)); setCapturing(null); setWarning(''); }
  }, [open, userId]);

  // Close on Escape (when not mid-capture).
  useEffect(() => {
    if (!open || capturing) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, capturing, onClose]);

  // Capture the next letter/number while setting a row (capture phase → beats other listeners).
  useEffect(() => {
    if (!capturing) return undefined;
    const onKey = (e) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.key === 'Escape') { setCapturing(null); return; }
      const k = (e.key || '').toLowerCase();
      if (!/^[a-z0-9]$/.test(k)) return; // one letter or number
      const clash = conflictFor(capturing, k, routes, custom);
      if (clash) { setWarning(`"${k.toUpperCase()}" is already used by ${labelFor(clash)}.`); return; }
      const next = { ...custom, [capturing]: k };
      setCustom(next); saveCustom(userId, next); onChange?.();
      setCapturing(null); setWarning('');
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [capturing, custom, routes, userId, onChange]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!open) return null;

  const clearRow = (route) => {
    const next = { ...custom, [route]: '' };
    setCustom(next); saveCustom(userId, next); onChange?.(); setWarning('');
  };
  const doReset = () => { resetCustom(userId); setCustom({}); onChange?.(); setWarning(''); };

  return (
    <div className="fixed inset-0 z-[60] flex items-start justify-center overflow-y-auto bg-black/40 p-4 sm:p-8" role="dialog" aria-modal="true" onClick={onClose}>
      <div className="w-full max-w-lg rounded-2xl bg-white shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-gray-100 px-5 py-4">
          <div>
            <h2 className="text-base font-bold text-gray-900">Keyboard shortcuts</h2>
            <p className="mt-0.5 text-xs text-gray-500">Press <Kbd>G</Kbd> then a letter to jump. Set your own below.</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1.5 text-gray-400 hover:bg-gray-100 hover:text-gray-700">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path strokeLinecap="round" d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </div>

        {warning && (
          <p className="mx-5 mt-3 rounded-lg bg-amber-50 px-3 py-2 text-xs font-medium text-amber-700">{warning}</p>
        )}

        <div className="max-h-[60vh] overflow-y-auto px-5 py-3">
          {groups.map((g) => (
            <div key={g.section} className="mb-3">
              <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-gray-400">{g.section}</p>
              <ul className="divide-y divide-gray-50">
                {g.links.map((l) => {
                  const letter = effectiveLetter(l.to, custom);
                  const isCap = capturing === l.to;
                  return (
                    <li key={l.to} className="flex items-center justify-between gap-3 py-2">
                      <span className="truncate text-sm text-gray-800">{l.label}</span>
                      <div className="flex shrink-0 items-center gap-2">
                        {isCap ? (
                          <span className="text-xs font-medium text-primary-600">Press a key…</span>
                        ) : letter ? (
                          <span className="inline-flex items-center gap-0.5"><Kbd>G</Kbd><Kbd>{letter.toUpperCase()}</Kbd></span>
                        ) : (
                          <span className="text-xs text-gray-300">—</span>
                        )}
                        <button type="button" onClick={() => { setWarning(''); setCapturing(isCap ? null : l.to); }}
                          className="rounded-md px-2 py-1 text-xs font-semibold text-primary-600 hover:bg-primary-50">
                          {isCap ? 'Cancel' : letter ? 'Change' : 'Set'}
                        </button>
                        {letter && !isCap && (
                          <button type="button" onClick={() => clearRow(l.to)} aria-label={`Clear ${l.label} shortcut`}
                            className="rounded-md px-1.5 py-1 text-xs text-gray-400 hover:bg-gray-100 hover:text-gray-600">
                            Clear
                          </button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>

        <div className="flex items-center justify-between border-t border-gray-100 px-5 py-3">
          <span className="text-xs text-gray-400">Tip: press <Kbd>?</Kbd> anytime to open this.</span>
          <button type="button" onClick={doReset} className="text-xs font-semibold text-gray-500 hover:text-gray-900 hover:underline underline-offset-2">
            Reset to defaults
          </button>
        </div>
      </div>
    </div>
  );
}
