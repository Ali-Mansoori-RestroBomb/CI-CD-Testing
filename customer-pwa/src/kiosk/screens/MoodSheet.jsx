/**
 * MoodSheet — "✨ Suggest me" flow for the kiosk. Preset mood chips + a
 * free-text craving box; either path asks the parent to fetch the store's own
 * dishes (via the mood engine) and shows them with a one-line reason to tap-add.
 * Presentational: the parent owns fetching + add-to-cart.
 */
import { useState } from 'react';

function CloseIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M18 6 6 18" /><path d="m6 6 12 12" />
    </svg>
  );
}
function Spinner() {
  return (
    <svg className="h-6 w-6 animate-spin text-stone-400" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 0 1 8-8V0C5.4 0 0 5.4 0 12h4z" />
    </svg>
  );
}

export default function MoodSheet({ presets = [], suggestions = [], loading = false, onPick, onCraving, onAddItem, onClose }) {
  const [craving, setCraving] = useState('');
  const submitCraving = () => {
    const text = craving.trim();
    if (text) onCraving?.(text);
  };

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-stone-50">
      <header className="flex items-center justify-between border-b border-stone-200 bg-white px-4 py-3">
        <h2 className="text-lg font-semibold text-stone-800">What are you in the mood for?</h2>
        <button type="button" onClick={onClose} aria-label="Close" className="rounded-full p-1 text-stone-500 hover:bg-stone-100">
          <CloseIcon />
        </button>
      </header>

      <div className="shrink-0 border-b border-stone-100 bg-white px-4 py-3">
        <div className="flex flex-wrap gap-2">
          {presets.map((p) => (
            <button
              key={p.mood}
              type="button"
              onClick={() => onPick?.(p.mood)}
              className="rounded-full border border-stone-200 bg-stone-50 px-4 py-2 text-sm font-medium text-stone-700 transition active:scale-95 hover:bg-stone-100"
            >
              {p.label}
            </button>
          ))}
        </div>
        <div className="mt-3 flex items-center gap-2">
          <input
            type="text"
            value={craving}
            onChange={(e) => setCraving(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') submitCraving(); }}
            placeholder="or tell us what you're craving…"
            className="flex-1 rounded-xl border border-stone-200 px-3 py-2 text-sm"
          />
          <button
            type="button"
            data-testid="mood-craving-submit"
            onClick={submitCraving}
            className="rounded-xl bg-primary-600 px-4 py-2 text-sm font-semibold text-white active:scale-95"
          >
            Go
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-4 py-4">
        {loading ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-stone-500">
            <Spinner /><p className="text-sm">Finding something for you…</p>
          </div>
        ) : suggestions.length === 0 ? (
          <p className="mt-8 text-center text-sm text-stone-400">Pick a mood or type a craving to get suggestions.</p>
        ) : (
          <ul className="mx-auto flex max-w-md flex-col gap-3">
            {suggestions.map((s) => (
              <li key={s.menuItemId}>
                <button
                  type="button"
                  onClick={() => onAddItem?.(s.menuItemId)}
                  className="flex w-full items-center gap-3 rounded-2xl border border-stone-200 bg-white p-3 text-left shadow-sm transition active:scale-[0.99]"
                >
                  {s.imageUrl && <img src={s.imageUrl} alt="" className="h-14 w-14 shrink-0 rounded-xl object-cover" />}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="truncate font-semibold text-stone-900">{s.name}</span>
                      <span className="shrink-0 text-sm font-medium text-stone-600">₹{s.price}</span>
                    </div>
                    {s.reason && <p className="mt-0.5 truncate text-xs text-stone-500">{s.reason}</p>}
                  </div>
                  <span className="shrink-0 rounded-full bg-primary-600 px-3 py-1 text-xs font-bold text-white">Add</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
