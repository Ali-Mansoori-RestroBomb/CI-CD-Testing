// VoteBar — the per-pick vote control + live tally. Counts how many group members
// voted for `slug` (from the votes map { deviceId: slug }), highlights the current
// device's choice, and calls onVote(slug) on tap.
//
// Rendered inside each GroupPickCard so the tally sits right on the card.
import { Check } from 'lucide-react'

export function VoteBar({ slug, votes = {}, myDeviceId, onVote }) {
  const tally = Object.values(votes).filter((s) => s === slug).length
  const mine = votes[myDeviceId] === slug

  return (
    <button
      type="button"
      onClick={() => onVote(slug)}
      aria-pressed={mine}
      className={[
        'btn-pill text-caption px-4 py-2 border transition flex items-center gap-2',
        mine
          ? 'bg-magenta text-canvas border-magenta'
          : 'bg-canvas-700 text-cream border-acid/40 hover:bg-canvas-600',
      ].join(' ')}
    >
      <span className="flex items-center gap-1">{mine ? <><Check size={13} aria-hidden /> my vote</> : 'vote'}</span>
      {tally > 0 && (
        <span className={mine ? 'text-canvas/80' : 'text-cream-dim'}>
          · {tally}
        </span>
      )}
    </button>
  )
}
