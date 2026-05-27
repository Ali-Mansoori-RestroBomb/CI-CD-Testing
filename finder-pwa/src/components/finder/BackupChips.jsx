// BackupChips — two backup picks below the main RecommendationCard.
// Smaller, denser cards, horizontally scrollable on mobile.

const PRICE_MARK = { value: '₹', mid: '₹₹', premium: '₹₹₹' }

export function BackupChips({ backups, onPick }) {
  if (!backups || backups.length === 0) return null
  return (
    <div className="mt-8">
      <p className="text-micro font-mono uppercase tracking-[0.22em] text-cream-dim mb-3 px-1">
        or these two backups ↓
      </p>
      <div className="flex flex-col gap-2">
        {backups.map((b, i) => (
          <button
            key={b.slug}
            onClick={() => onPick(b)}
            className={[
              'group relative flex items-center gap-3 p-3 pr-4 rounded-card text-left',
              'bg-canvas-700 hover:bg-canvas-600 transition',
              'border-l-2 border-transparent hover:border-cyan',
            ].join(' ')}
          >
            {/* Photo thumbnail (or gradient fallback) */}
            <span
              aria-hidden
              className="relative shrink-0 size-16 rounded-card overflow-hidden bg-canvas-600"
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

            <div className="flex-1 min-w-0">
              <p className="display text-h3 lowercase tight truncate">
                {b.name}
              </p>
              <p className="text-caption font-mono text-cream-muted truncate">
                {b.area}
                {b.rating && <> · ★ {b.rating.toFixed(1)}</>}
                {b.cuisines?.length > 0 && (
                  <> · {b.cuisines[0]}</>
                )}
              </p>
            </div>
            <span className="text-cream-muted text-2xl shrink-0 group-hover:text-cyan group-hover:translate-x-0.5 transition">
              →
            </span>
            <span
              className="absolute top-2 right-2 sticker bg-canvas text-cream-muted text-[10px] !py-1 !px-2"
              style={{ '--sticker-tilt': '0deg' }}
            >
              {PRICE_MARK[b.priceBand] || '₹₹'}
            </span>
          </button>
        ))}
      </div>
    </div>
  )
}
