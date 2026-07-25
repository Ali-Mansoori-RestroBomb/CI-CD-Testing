/**
 * MoodSheet — "✨ Suggest me" flow for the kiosk. Warm, cafe-feel mood picker:
 * colourful mood chips + a free-text craving box; either path asks the parent
 * to fetch the store's own dishes (via the mood engine) and shows them as
 * appetising cards with a one-line reason to tap-add. Presentational.
 */
import { useState } from 'react';

// Warm tint per mood so the picker "feels" like a mood board, not a form.
const MOOD_TINT = {
  celebratory: 'from-rose-100 to-rose-50 text-rose-700 ring-rose-200',
  light_easy: 'from-sky-100 to-sky-50 text-sky-700 ring-sky-200',
  adventurous: 'from-orange-100 to-orange-50 text-orange-700 ring-orange-200',
  comfort_food: 'from-amber-100 to-amber-50 text-amber-800 ring-amber-200',
  healthy: 'from-emerald-100 to-emerald-50 text-emerald-700 ring-emerald-200',
  quick_bite: 'from-violet-100 to-violet-50 text-violet-700 ring-violet-200',
};
const DEFAULT_TINT = 'from-stone-100 to-stone-50 text-stone-700 ring-stone-200';

function CloseIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M18 6 6 18" /><path d="m6 6 12 12" />
    </svg>
  );
}
function SparkleIcon({ className }) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>
      <path d="M12 3v4M12 17v4M3 12h4M17 12h4M5.6 5.6l2.8 2.8M15.6 15.6l2.8 2.8M18.4 5.6l-2.8 2.8M8.4 15.6l-2.8 2.8" />
    </svg>
  );
}
function Spinner() {
  return (
    <svg className="h-7 w-7 animate-spin text-primary-500" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 0 1 8-8V0C5.4 0 0 5.4 0 12h4z" />
    </svg>
  );
}

export default function MoodSheet({ presets = [], suggestions = [], loading = false, onPick, onCraving, onAddItem, onClose }) {
  const [craving, setCraving] = useState('');
  const [activeMood, setActiveMood] = useState(null);
  const submitCraving = () => {
    const text = craving.trim();
    if (text) { setActiveMood(null); onCraving?.(text); }
  };
  const pick = (mood) => { setActiveMood(mood); onPick?.(mood); };

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-gradient-to-b from-primary-50/60 via-stone-50 to-stone-50">
      <header className="flex items-start justify-between px-5 pt-5 pb-3">
        <div className="flex items-center gap-2.5">
          <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-gradient-to-br from-primary-500 to-primary-600 text-white shadow-lg shadow-primary-600/30">
            <SparkleIcon className="motion-safe:animate-pulse" />
          </span>
          <div>
            <h2 className="text-xl font-extrabold leading-tight text-stone-900">What are you in the mood for?</h2>
            <p className="text-sm text-stone-500">Tap a vibe and we’ll pick from the menu.</p>
          </div>
        </div>
        <button type="button" onClick={onClose} aria-label="Close" className="mt-1 rounded-full p-1 text-stone-400 hover:bg-white/60">
          <CloseIcon />
        </button>
      </header>

      <div className="shrink-0 px-5 pb-4">
        <div className="flex flex-wrap gap-2.5">
          {presets.map((p) => {
            const tint = MOOD_TINT[p.mood] || DEFAULT_TINT;
            const on = activeMood === p.mood;
            return (
              <button
                key={p.mood}
                type="button"
                onClick={() => pick(p.mood)}
                className={`select-none rounded-2xl bg-gradient-to-br px-4 py-2.5 text-[15px] font-bold shadow-sm ring-1 ring-inset transition-transform duration-100 [touch-action:manipulation] active:scale-95 ${tint} ${on ? 'scale-[1.03] ring-2 shadow-md' : ''}`}
              >
                {p.label}
              </button>
            );
          })}
        </div>
        <div className="mt-3 flex items-center gap-2">
          <input
            type="text"
            value={craving}
            onChange={(e) => setCraving(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') submitCraving(); }}
            placeholder="or tell us what you're craving…"
            className="flex-1 rounded-2xl border border-stone-200 bg-white px-4 py-3 text-[15px] shadow-sm focus:border-primary-400 focus:outline-none focus:ring-2 focus:ring-primary-100"
          />
          <button
            type="button"
            data-testid="mood-craving-submit"
            onClick={submitCraving}
            className="rounded-2xl bg-gradient-to-br from-primary-500 to-primary-600 px-5 py-3 text-[15px] font-bold text-white shadow-md shadow-primary-600/30 [touch-action:manipulation] active:scale-95"
          >
            Go
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-5 pb-6">
        {loading ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 text-stone-500">
            <Spinner /><p className="text-sm font-medium">Curating something for you…</p>
          </div>
        ) : suggestions.length === 0 ? (
          <div className="mt-10 flex flex-col items-center gap-2 text-center text-stone-400">
            <SparkleIcon className="text-primary-300" />
            <p className="text-sm">Pick a vibe or type a craving to see picks.</p>
          </div>
        ) : (
          <ul className="mx-auto flex max-w-md flex-col gap-3">
            {suggestions.map((s) => (
              <li key={s.menuItemId}>
                <button
                  type="button"
                  onClick={() => onAddItem?.(s.menuItemId)}
                  className="flex w-full items-center gap-3.5 rounded-3xl border border-stone-100 bg-white p-3 text-left shadow-sm transition-transform duration-100 [touch-action:manipulation] active:scale-[0.99]"
                >
                  {s.imageUrl ? (
                    <img src={s.imageUrl} alt="" className="h-20 w-20 shrink-0 rounded-2xl object-cover" />
                  ) : (
                    <div className="h-20 w-20 shrink-0 rounded-2xl bg-gradient-to-br from-stone-100 to-stone-200" />
                  )}
                  <div className="min-w-0 flex-1">
                    <span className="block truncate text-base font-bold text-stone-900">{s.name}</span>
                    {s.reason && <p className="mt-0.5 line-clamp-2 text-[13px] italic leading-snug text-stone-500">“{s.reason}”</p>}
                    <span className="mt-1 inline-block text-sm font-semibold text-stone-700">₹{s.price}</span>
                  </div>
                  <span className="shrink-0 self-center rounded-full bg-gradient-to-br from-primary-500 to-primary-600 px-4 py-2 text-sm font-bold text-white shadow-sm">Add</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
