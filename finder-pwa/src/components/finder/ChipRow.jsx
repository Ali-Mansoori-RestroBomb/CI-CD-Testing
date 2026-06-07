// Tappable quick-reply chips (disambiguation options + proactive next-steps).
// Sits above the always-present text input; tapping submits the chip's text.
// A chip is either a plain string (LLM propose_replies chips) or a
// { label, value } object (client fallback chips). The LABEL is shown; the
// (clean, emoji-free) VALUE is what onTap submits.
export function ChipRow({ chips, onTap, disabled = false }) {
  const items = (chips || [])
    .filter(Boolean)
    .map((c) => (c && typeof c === 'object')
      ? { label: c.label ?? String(c.value ?? ''), value: String(c.value ?? c.label ?? '') }
      : { label: String(c), value: String(c) })
    .filter((c) => c.value)
  if (items.length === 0) return null
  return (
    <div className="flex flex-wrap gap-2 px-5 pb-2 max-w-xl mx-auto w-full">
      {items.map((c, i) => (
        <button key={`${c.value}-${i}`} type="button" disabled={disabled}
          onClick={() => !disabled && onTap(c.value)}
          className="btn-pill bg-canvas-700 text-cream text-caption px-3 py-1.5 border border-acid/40 disabled:opacity-50">
          {c.label}
        </button>
      ))}
    </div>
  )
}
