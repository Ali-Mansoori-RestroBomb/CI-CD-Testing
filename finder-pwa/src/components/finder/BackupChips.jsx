import { Star } from 'lucide-react'
// BackupChips — two backup picks below the main RecommendationCard.
// Vertical stack of taller cards so cuisine + area + rating fit cleanly
// at 390px without truncation ellipsis.

const PRICE_MARK = { value: '₹', mid: '₹₹', premium: '₹₹₹' }

export function BackupChips({ backups, onPick }) {
  if (!backups || backups.length === 0) return null
  return (
    <div className="mt-8">
      <p className="text-micro font-mono uppercase tracking-[0.22em] text-cream-dim mb-3 px-1">
        or these two backups ↓
      </p>
      <div className="flex flex-col gap-2.5">
        {backups.map((b, i) => (
          <button
            key={b.slug}
            onClick={() => onPick(b)}
            className={[
              'group relative flex items-stretch gap-3 p-3 pr-4 rounded-card text-left',
              'bg-canvas-700 hover:bg-canvas-600 active:scale-[0.99] transition',
              'border-l-2 border-transparent hover:border-cyan',
              'min-h-[88px]',
            ].join(' ')}
          >
            {/* Photo thumbnail (or gradient fallback) */}
            <span
              aria-hidden
              className="relative shrink-0 w-16 h-full min-h-[68px] rounded-card overflow-hidden bg-canvas-600"
              style={{
                backgroundImage: b.photoUrl
                  ? `url("${b.photoUrl}")`
                  : `linear-gradient(135deg, #ff007a, #ea580c ${30 + i * 20}%, #c4ff00)`,
                backgroundSize: 'cover',
                backgroundPosition: 'center',
              }}
            >
              <span
                className="absolute bottom-0.5 left-1 display text-h3 tight text-cream"
                style={{ fontVariationSettings: "'wdth' 72, 'opsz' 96", textShadow: '0 1px 2px rgba(0,0,0,0.6)' }}
              >
                {String(i + 2).padStart(2, '0')}
              </span>
            </span>

            <div className="flex-1 min-w-0 flex flex-col justify-center py-1 pr-2">
              <p className="display text-h3 lowercase tight leading-tight line-clamp-1">
                {b.name}
              </p>
              <p className="mt-1 text-caption font-mono text-cream-muted leading-snug">
                {b.area}
                {b.rating != null && <> · <Star size={10} fill="currentColor" aria-hidden /> {b.rating.toFixed(1)}</>}
              </p>
              {b.cuisines?.length > 0 && (
                <p className="mt-0.5 text-caption text-cream-dim leading-snug">
                  {b.cuisines[0]}
                </p>
              )}
            </div>

            <div className="shrink-0 flex flex-col items-end justify-between py-1">
              <span
                className="sticker bg-canvas text-cream-muted text-[10px] !py-1 !px-2"
                style={{ '--sticker-tilt': '0deg' }}
              >
                {PRICE_MARK[b.priceBand] || '₹₹'}
              </span>
              <span className="text-cream-muted text-xl group-hover:text-cyan group-hover:translate-x-0.5 transition leading-none">
                →
              </span>
            </div>
          </button>
        ))}
      </div>
    </div>
  )
}
