import { Star } from 'lucide-react'
// Deep-Dive P2 — as-you-type name matches under the concierge input. A small,
// subordinate dropdown panel (NOT a separate search bar): the concierge stays
// the hero input; this is its fast lane. Tap a row → deep-dive page.
export function SearchSuggestions({ suggestions, onPick }) {
  if (!suggestions?.length) return null
  return (
    <ul
      role="listbox"
      aria-label="Name matches"
      className="max-w-xl mx-auto w-full px-5 pb-1 flex flex-col gap-1"
    >
      {suggestions.map((s) => (
        <li key={s.slug}>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}  // fire before the input's blur
            onClick={() => onPick(s)}
            className="w-full text-left rounded-xl bg-canvas-700 px-3.5 py-2 flex items-center justify-between gap-3 active:bg-canvas-600"
          >
            <span className="min-w-0">
              <span className="text-cream text-sm leading-tight truncate">{s.name}</span>
              {s.area && (
                <span className="font-mono text-micro text-cream-dim ml-1.5">· {s.area}</span>
              )}
            </span>
            {s.rating != null && (
              <span className="font-mono text-micro text-cream-dim shrink-0 inline-flex items-center gap-0.5"><Star size={10} fill="currentColor" aria-hidden /> {s.rating}</span>
            )}
          </button>
        </li>
      ))}
    </ul>
  )
}
