// PhotoGallery — horizontal scroll snap of restaurant photos.
// Used on RestaurantRoute. The first photo is the hero (already shown
// at full width up top); this component shows photos 2..N as a side-
// scrolling rail with snap-x for the touch feel.

export function PhotoGallery({ photos, name }) {
  const list = (photos || []).filter(Boolean)
  if (list.length < 2) return null  // hero alone is enough

  return (
    <div className="mt-7 -mx-5">
      <p className="text-micro font-mono uppercase tracking-[0.22em] text-cream-dim mb-3 px-5">
        ↓ {list.length} photos
      </p>
      <div className="flex gap-2 overflow-x-auto no-scrollbar px-5 pb-2 snap-x snap-mandatory">
        {list.slice(0, 8).map((url, i) => (
          <a
            key={url + i}
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            className="shrink-0 snap-start relative w-64 sm:w-72 aspect-[4/5] rounded-card overflow-hidden bg-canvas-700"
            aria-label={`${name} photo ${i + 1}`}
          >
            <img
              src={url}
              alt={`${name} ${i + 1}`}
              loading="lazy"
              className="absolute inset-0 w-full h-full object-cover transition-transform duration-500 hover:scale-105"
            />
            {/* Subtle bottom darken so the corner label is legible */}
            <span
              aria-hidden
              className="absolute inset-0 bg-gradient-to-b from-transparent via-transparent to-canvas/55"
            />
            <span
              className="absolute bottom-3 left-3 sticker bg-cream text-canvas !py-1 !px-2 text-[10px]"
              style={{ '--sticker-tilt': '-3deg' }}
            >
              {String(i + 1).padStart(2, '0')} / {String(Math.min(list.length, 8)).padStart(2, '0')}
            </span>
          </a>
        ))}
      </div>
    </div>
  )
}
