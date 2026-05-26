// CinematicWelcome — full-bleed hero, step 1.
// Mumbai-after-dark energy: black canvas, neon vignette, oversized headline
// bleeding off the right edge, a marquee of food emoji along the bottom.

const TICKER_TAGS = [
  'cozy', 'lively', 'romantic', 'chill', 'classy', 'fun', 'aesthetic',
  'date night', 'first ever', 'drinks first', 'parents in town',
  'first salary', 'cheat day', 'rainy night', 'rooftop',
]

const EMOJIS = ['🍜', '🍕', '🌮', '🍣', '🍔', '🍱', '🥟', '🍛', '🥘', '🍝', '🌶️', '🥂', '🍷', '🍰']

export function CinematicWelcome({ onStart, city = 'mumbai' }) {
  return (
    <section className="stage flex flex-col">
      {/* Top bar — meta */}
      <header className="relative z-10 px-5 pt-5 flex items-start justify-between">
        <div className="flex items-center gap-2">
          <span
            className="sticker bg-cream text-canvas"
            style={{ '--sticker-tilt': '-3deg' }}
          >
            ● Restrobomb
          </span>
        </div>
        <span
          className="sticker bg-magenta text-cream"
          style={{ '--sticker-tilt': '3deg' }}
        >
          beta · {city}
        </span>
      </header>

      {/* Headline that bleeds off the right edge */}
      <div className="relative z-10 flex-1 flex flex-col justify-center stagger">
        <p className="px-5 mb-3 text-micro uppercase tracking-[0.18em] text-cream-muted">
          a neutral finder — not a list, not an ad
        </p>

        <h1 className="bleed-headline px-5 -mr-6 sm:-mr-16">
          tonight in
          <br />
          <span className="text-flame relative inline-block">
            mumbai
            <span
              className="absolute -right-3 -top-2 text-cyan text-h2 font-mono"
              aria-hidden="true"
            >
              ·
            </span>
          </span>
          <span className="text-magenta">.</span>
        </h1>

        <p className="px-5 mt-7 max-w-md text-lead text-cream-muted">
          one confident pick, two backups, in your language.
          <span className="annotated text-acid ml-1">no SEO games.</span>
        </p>

        {/* CTA + meta row */}
        <div className="px-5 mt-10 flex items-center gap-4">
          <button
            onClick={onStart}
            className="btn-pill bg-flame text-canvas hover:bg-flame-500 shadow-glow-flame relative overflow-hidden"
          >
            <span className="relative z-10">where shall we go →</span>
            <span
              aria-hidden
              className="absolute inset-0 bg-gradient-to-r from-flame via-magenta to-flame opacity-0 hover:opacity-30 transition-opacity duration-500"
            />
          </button>

          <span className="text-caption text-cream-dim font-mono">
            ~ 3,500 spots indexed
          </span>
        </div>
      </div>

      {/* Mood-tag ticker row */}
      <div className="relative z-10 mt-6 mb-3 overflow-hidden">
        <div className="flex gap-3 px-5 no-scrollbar animate-[marquee_45s_linear_infinite] whitespace-nowrap">
          {[...TICKER_TAGS, ...TICKER_TAGS].map((tag, i) => (
            <span
              key={i}
              className="text-caption font-mono text-cream-muted px-3 py-1 border border-canvas-500 rounded-chip shrink-0"
            >
              {tag}
            </span>
          ))}
        </div>
      </div>

      {/* Food-emoji marquee — runs right to left at a different pace */}
      <div className="relative z-10 mb-6 overflow-hidden">
        <div
          className="flex gap-7 whitespace-nowrap text-4xl"
          style={{ animation: 'marquee 60s linear infinite', willChange: 'transform' }}
        >
          {[...EMOJIS, ...EMOJIS, ...EMOJIS].map((e, i) => (
            <span key={i} className="shrink-0 opacity-80">{e}</span>
          ))}
        </div>
      </div>

      {/* Footer signature */}
      <footer className="relative z-10 px-5 pb-5 flex items-center justify-between text-micro text-cream-dim">
        <span className="font-mono uppercase tracking-[0.2em]">v0 · earn not buy</span>
        <span className="font-mono uppercase tracking-[0.2em]">
          🇮🇳 made for india
        </span>
      </footer>
    </section>
  )
}
