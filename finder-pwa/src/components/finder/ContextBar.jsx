// Visible session memory (spec §5.4): a slim row of the axes the session
// already knows — area, dietary, mood — each a tap-to-change chip. The
// opposite of re-asking: the diner SEES it remembers, corrections are a tap.
import { Pencil } from 'lucide-react'

export function ContextBar({ axes = {}, onEdit }) {
  const entries = Object.entries(axes).filter(([, v]) => v)
  if (!entries.length) return null
  return (
    <div
      className="flex gap-2 overflow-x-auto px-5 py-1.5 shrink-0"
      data-testid="context-bar"
    >
      {entries.map(([axis, value]) => (
        <button
          key={axis}
          onClick={() => onEdit?.(axis, value)}
          className="chip chip-action shrink-0"
          aria-label={`change ${axis}`}
        >
          {String(value)} <Pencil size={11} aria-hidden />
        </button>
      ))}
    </div>
  )
}
