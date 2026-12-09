/**
 * MoodSheet — "✨ Suggest me" flow, as a centered card modal. A craving text box
 * on top, colourful mood chips, then the store's own dishes as appetising cards
 * with a one-line reason. Presentational: the parent fetches + adds to cart.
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
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>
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
  const pick = (mood) => { setActiveMood(mood); setCraving(''); onPick?.(mood); };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-stone-900/50 p-4 backdrop-blur-sm" onClick={onClose}>
      <div
        className="flex max-h-[88vh] w-full max-w-md flex-col overflow-hidden rounded-3xl bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="relative shrink-0 bg-gradient-to-br from-primary-500 to-primary-600 px-5 pb-5 pt-5 text-white">
          <button type="button" onClick={onClose} aria-label="Close" className="absolute right-3 top-3 rounded-full p-1 text-white/80 hover:bg-white/15">
            <CloseIcon />
          </button>
          <div className="flex items-center gap-2">
            <SparkleIcon className="motion-safe:animate-pulse" />
            <h2 className="text-lg font-extrabold">What are you in the mood for?</h2>
          </div>
          {/* Text box on top */}
          <div className="mt-3 flex gap-2">
            <input
              type="text"
              value={craving}
              onChange={(e) => setCraving(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') submitCraving(); }}
              placeholder="Tell us what you're craving…"
              className="min-w-0 flex-1 rounded-xl border-0 bg-white px-3.5 py-2.5 text-[15px] text-stone-900 placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-white/70"
            />
            <button
              type="button"
              data-testid="mood-craving-submit"
              onClick={submitCraving}
              className="rounded-xl bg-stone-900 px-4 py-2.5 text-[15px] font-bold text-white shadow-sm [touch-action:manipulation] active:scale-95"
            >
              Go
            </button>
          </div>
        </div>

        {/* Mood chips */}
        <div className="shrink-0 border-b border-stone-100 px-5 py-3">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-stone-400">Or pick a vibe</p>
          <div className="flex flex-wrap gap-2">
            {presets.map((p) => {
              const tint = MOOD_TINT[p.mood] || DEFAULT_TINT;
              const on = activeMood === p.mood;
              return (
                <button
                  key={p.mood}
                  type="button"
                  onClick={() => pick(p.mood)}
                  className={`select-none rounded-full bg-gradient-to-br px-3.5 py-2 text-sm font-bold shadow-sm ring-1 ring-inset transition-transform [touch-action:manipulation] active:scale-95 ${tint} ${on ? 'scale-[1.03] ring-2 shadow-md' : ''}`}
                >
                  {p.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Results */}
        <div className="min-h-[8rem] flex-1 overflow-y-auto px-5 py-4">
          {loading ? (
            <div className="flex h-32 flex-col items-center justify-center gap-2 text-stone-500">
              <Spinner /><p className="text-sm font-medium">Curating something for you…</p>
            </div>
          ) : suggestions.length === 0 ? (
            <div className="flex h-32 flex-col items-center justify-center gap-2 text-center text-stone-400">
              <SparkleIcon className="text-primary-300" />
              <p className="text-sm">Pick a vibe or type a craving to see picks.</p>
            </div>
          ) : (
            <ul className="flex flex-col gap-3">
              {suggestions.map((s) => (
                <li key={s.menuItemId}>
                  <button
                    type="button"
                    onClick={() => onAddItem?.(s.menuItemId)}
                    className="flex w-full items-center gap-3 rounded-2xl border border-stone-100 bg-white p-2.5 text-left shadow-sm transition-transform [touch-action:manipulation] active:scale-[0.99]"
                  >
                    {s.imageUrl ? (
                      <img src={s.imageUrl} alt="" className="h-16 w-16 shrink-0 rounded-xl object-cover" />
                    ) : (
                      <div className="h-16 w-16 shrink-0 rounded-xl bg-gradient-to-br from-stone-100 to-stone-200" />
                    )}
                    <div className="min-w-0 flex-1">
                      <span className="block truncate text-[15px] font-bold text-stone-900">{s.name}</span>
                      {s.reason && <p className="mt-0.5 line-clamp-2 text-xs italic leading-snug text-stone-500">“{s.reason}”</p>}
                      <span className="mt-0.5 inline-block text-sm font-semibold text-stone-700">₹{s.price}</span>
                    </div>
                    <span className="shrink-0 self-center rounded-full bg-gradient-to-br from-primary-500 to-primary-600 px-3.5 py-2 text-sm font-bold text-white shadow-sm">Add</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
