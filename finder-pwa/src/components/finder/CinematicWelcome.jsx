// CinematicWelcome — full-bleed hero with the natural-language search bar
// as the centerpiece, quick-vibe chips below, and a small fallback link
// to the structured intake flow.

import { useState } from 'react'
import { SearchBar } from './SearchBar'
import { QuickPrompts } from './QuickPrompts'

export function CinematicWelcome({ onSubmitQuery, onStartGuided, city = 'mumbai' }) {
  const [q, setQ] = useState('')

  return (
    <section className="stage flex flex-col">
      {/* Top bar */}
      <header className="relative z-10 px-5 pt-5 flex items-start justify-between">
        <span
          className="sticker bg-cream text-canvas"
          style={{ '--sticker-tilt': '-3deg' }}
        >
          ● Restrobomb
        </span>
        <span
          className="sticker bg-magenta text-cream"
          style={{ '--sticker-tilt': '3deg' }}
        >
          beta · {city}
        </span>
      </header>

      {/* Hero block */}
      <div className="relative z-10 flex-1 flex flex-col justify-end pb-6 stagger">
        <p className="px-5 mb-3 text-micro uppercase tracking-[0.18em] text-cream-muted">
          tonight in mumbai — say it your way
        </p>

        <h1 className="bleed-headline px-5 -mr-6 sm:-mr-16">
          where are
          <br />
          we <span className="text-flame relative inline-block">
            eating
            <span
              className="absolute -right-3 -top-2 text-cyan text-h2 font-mono"
              aria-hidden="true"
            >·</span>
          </span>
          <span className="text-magenta">?</span>
        </h1>

        {/* The new front door */}
        <div className="px-5 mt-8 pb-1">
          <SearchBar
            value={q}
            onChange={setQ}
            onSubmit={(text) => onSubmitQuery(text)}
          />
        </div>
      </div>

      {/* Quick-vibe chip rail */}
      <div className="relative z-10 pt-7">
        <p className="px-5 mb-1 text-micro font-mono uppercase tracking-[0.22em] text-cream-dim">
          ↓ or tap a vibe — instant pick
        </p>
        <QuickPrompts onPick={(preset) => onSubmitQuery(preset)} />
      </div>

      {/* Fallback link to structured flow */}
      <div className="relative z-10 px-5 mt-3 mb-6 flex items-center justify-between">
        <button
          onClick={onStartGuided}
          className="text-caption font-mono uppercase tracking-[0.18em] text-cream-muted hover:text-cream transition"
        >
          ↺ step through it instead
        </button>
        <span className="text-caption text-cream-dim font-mono">~ 3,500 spots</span>
      </div>

      <footer className="relative z-10 px-5 pb-5 flex items-center justify-between text-micro font-mono uppercase tracking-[0.2em] text-cream-dim">
        <span>v0 · earn not buy</span>
        <span>🇮🇳 made for india</span>
      </footer>
    </section>
  )
}
