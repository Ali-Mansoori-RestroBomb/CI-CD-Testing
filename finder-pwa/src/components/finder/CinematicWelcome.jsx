// CinematicWelcome — full-bleed hero with the natural-language search bar
// as the centerpiece, quick-vibe chips below, and a small fallback link
// to the structured intake flow.

import { useEffect, useState } from 'react'
import { SearchBar } from './SearchBar'
import { QuickPrompts } from './QuickPrompts'

const RETURNING_KEY = 'finder.returningUser'

function isReturning() {
  try { return localStorage.getItem(RETURNING_KEY) === '1' }
  catch { return false }
}

export function CinematicWelcome({ onSubmitQuery, onStartGuided, onAskGroup = () => {}, city = 'mumbai', initialQuery = '' }) {
  const [q, setQ] = useState(initialQuery)
  const [returning, setReturning] = useState(true)

  // Resolve on mount so SSR / tests with no localStorage default to "returning".
  useEffect(() => { setReturning(isReturning()) }, [])

  function handleSubmit(text) {
    try { localStorage.setItem(RETURNING_KEY, '1') } catch {}
    onSubmitQuery(text)
  }

  return (
    <section className="stage flex flex-col">
      {/* Flavor orb — soft neon glow behind the hero (neon-zine glass). Sits at
          z-0 under every z-10 block; .stage's overflow:hidden clips the bleed. */}
      <div aria-hidden className="flavor-orb"
        style={{ top: '108px', right: '-44px', width: '300px', height: '300px', zIndex: 0 }} />

      {/* Top sticker bar */}
      <header className="relative z-10 px-5 pt-5 pb-2 flex items-start justify-between">
        <span
          className="sticker bg-cream text-canvas"
          style={{ '--sticker-tilt': '-3deg' }}
        >
          ● Restrobomb
        </span>
        <span
          className="sticker bg-magenta text-cream"
          style={{ '--sticker-tilt': '3deg' }}
          data-testid={returning ? 'welcome-returning' : 'welcome-new'}
        >
          {returning ? `beta · ${city}` : `welcome · ${city}`}
        </span>
      </header>

      {/* Hero block — top-half: tagline + headline */}
      <div className="relative z-10 pt-6 stagger">
        <p className="px-5 mb-2 text-micro font-mono uppercase tracking-[0.2em] text-cream-muted">
          tonight in {city} — say it your way
        </p>

        <h1 className="hero-headline px-5">
          <span className="block">where are</span>
          <span className="block">
            we <span className="text-flame">eating</span><span className="text-magenta">?</span>
          </span>
        </h1>
      </div>

      {/* Search bar — primary affordance, anchored above the fold.
          The shared `concierge-input` view-transition-name lets the browser
          MORPH this box into the chat composer on submit (see ConciergeRoute). */}
      <div className="relative z-10 px-5 mt-7 pb-1" style={{ viewTransitionName: 'concierge-input' }}>
        <SearchBar
          value={q}
          onChange={setQ}
          onSubmit={handleSubmit}
        />
      </div>

      {/* Quick-vibe rail — 2-column grid */}
      <div className="relative z-10 pt-9 pb-3">
        <p className="px-5 mb-3 text-micro font-mono uppercase tracking-[0.22em] text-cream-dim">
          ↓ or tap a vibe — instant pick
        </p>
        <QuickPrompts onPick={handleSubmit} />
      </div>

      {/* Grounded secondary affordance — feels deliberate, not floating */}
      <div className="relative z-10 px-5 mt-4 mb-3">
        <div className="glass rounded-card px-4 py-3 flex items-center justify-between gap-3">
          <button
            onClick={onStartGuided}
            className="flex-1 text-left min-h-[44px] flex flex-col justify-center"
          >
            <span className="display text-h3 lowercase tight leading-none">
              step through it
            </span>
            <span className="block text-micro font-mono uppercase tracking-[0.18em] text-cream-dim mt-1">
              mood · budget · area
            </span>
          </button>
          <span className="shrink-0 sticker bg-cyan text-canvas" style={{ '--sticker-tilt': '-3deg' }}>
            ~3.5k spots
          </span>
        </div>
      </div>

      {/* Group decision — the front door to the "ask the group" viral loop.
          Mirrors the magenta brand of GroupNewRoute's "group decision" sticker. */}
      <div className="relative z-10 px-5 mt-3 mb-3">
        <button
          onClick={onAskGroup}
          className="glass rounded-card w-full px-4 py-3 flex items-center justify-between gap-3 text-left"
        >
          <span className="flex-1 min-h-[44px] flex flex-col justify-center">
            <span className="display text-h3 lowercase tight leading-none">
              👥 decide together
            </span>
            <span className="block text-micro font-mono uppercase tracking-[0.18em] text-cream-dim mt-1">
              with friends · share a link
            </span>
          </span>
          <span className="shrink-0 sticker bg-magenta text-cream" style={{ '--sticker-tilt': '3deg' }}>
            group
          </span>
        </button>
      </div>

      <footer className="relative z-10 px-5 pb-5 pt-1 flex items-center justify-between text-micro font-mono uppercase tracking-[0.2em] text-cream-dim">
        <span>v0 · earn not buy</span>
        <span>🇮🇳 made for india</span>
      </footer>

      <style>{`
        .hero-headline {
          font-family: 'Bricolage Grotesque', serif;
          font-weight: 700;
          line-height: 0.86;
          letter-spacing: -0.045em;
          font-variation-settings: 'wdth' 80, 'opsz' 96;
          font-size: clamp(56px, 14vw, 160px);
        }
        @media (max-width: 400px) {
          .hero-headline { font-size: 60px; }
        }
      `}</style>
    </section>
  )
}
