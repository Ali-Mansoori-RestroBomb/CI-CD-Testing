// ConfidenceBadge — sticker that telegraphs how trustworthy the recommendation is.
// Acid green = verified by diners. Magenta-ish = public-only (you can be first).
import { Star } from 'lucide-react'

const LABELS = {
  verified: {
    text: 'verified by diners',
    bg: 'bg-acid',
    fg: 'text-canvas',
    tilt: '-4deg',
  },
  'community-light': {
    text: 'lightly verified',
    bg: 'bg-cyan',
    fg: 'text-canvas',
    tilt: '3deg',
  },
  'public-only': {
    text: 'public data — be the first to tag',
    bg: 'bg-cream',
    fg: 'text-canvas',
    tilt: '-3deg',
  },
  'low-match': {
    text: 'closest match',
    bg: 'bg-canvas-600',
    fg: 'text-cream',
    tilt: '4deg',
  },
}

export function ConfidenceBadge({ level = 'public-only' }) {
  const cfg = LABELS[level] || LABELS['public-only']
  return (
    <span
      className={`sticker ${cfg.bg} ${cfg.fg} animate-sticker-in`}
      style={{ '--sticker-tilt': cfg.tilt }}
    >
      <Star size={10} fill="currentColor" aria-hidden /> {cfg.text}
    </span>
  )
}
