// Tappable quick-reply chips (disambiguation options + proactive next-steps).
// Sits above the always-present text input; tapping submits the chip's text.
export function ChipRow({ chips, onTap, disabled = false }) {
  const items = (chips || []).filter(Boolean)
  if (items.length === 0) return null
  return (
    <div className="flex flex-wrap gap-2 px-5 pb-2 max-w-xl mx-auto w-full">
      {items.map((c, i) => (
        <button key={`${c}-${i}`} type="button" disabled={disabled}
          onClick={() => !disabled && onTap(c)}
          className="btn-pill bg-canvas-700 text-cream text-caption px-3 py-1.5 border border-acid/40 disabled:opacity-50">
          {c}
        </button>
      ))}
    </div>
  )
}
