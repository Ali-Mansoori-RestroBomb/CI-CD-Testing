// WelcomeRoute — hero with free-form search + quick prompts (primary path)
// AND a "step through it" link that drops into structured intake (mood/etc).
// Out-of-Mumbai users auto-redirect to /coming-soon via useGeoCity.

import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { CinematicWelcome } from '../components/finder/CinematicWelcome'
import { MoodGrid } from '../components/finder/MoodGrid'
import { useGeoCity } from '../hooks/useGeoCity'
import { useFinderSession } from '../context/FinderSessionContext'
import { track } from '../lib/track'
import { withViewTransition } from '../lib/viewTransition'

export default function WelcomeRoute() {
  const nav = useNavigate()
  const geo = useGeoCity()
  const { state, dispatch } = useFinderSession()
  const [phase, setPhase] = useState('hero')
  // The no-match "refine my search" CTA routes here with ?q=… — prefill the
  // search box so the user can edit + retry instead of losing their query
  // (audit M2: previously navigated to / which ignored the param).
  const [params] = useSearchParams()
  const initialQuery = params.get('q') || ''

  useEffect(() => {
    if (geo.state === 'ready' && !geo.isLive) {
      track('coverage_miss', { area: geo.city })
      nav('/coming-soon', { state: { city: geo.city, message: geo.message } })
    }
  }, [geo, nav])

  // Free-form / chip submission opens the AI concierge with the typed text as
  // the initial query — the concierge chat is the ONE primary hero input.
  // (/find single-shot recommend still exists, reachable via the guided flow.)
  function handleQuery(rawQuery) {
    // Morph the hero box into the chat composer via the View Transitions API
    // (shared `concierge-input` name). Falls back to a plain navigate when the
    // API is unsupported — withViewTransition runs fn() synchronously then.
    withViewTransition(() => nav('/chat', { state: { initialQuery: rawQuery } }))
  }

  // Group decision — the front door to the B3 "ask the group" loop.
  function handleAskGroup() {
    track('group_start', { source: 'home' })
    nav('/group/new')
  }

  if (phase === 'hero') {
    return (
      <CinematicWelcome
        city={geo.city || 'mumbai'}
        initialQuery={initialQuery}
        onSubmitQuery={handleQuery}
        onStartGuided={() => setPhase('mood')}
        onAskGroup={handleAskGroup}
      />
    )
  }

  // Structured-flow fallback: mood selection
  return (
    <section className="stage flex flex-col">
      <header className="relative z-10 px-5 pt-5 flex items-center justify-between">
        <button
          onClick={() => setPhase('hero')}
          className="text-cream-muted text-caption font-mono uppercase tracking-[0.18em] hover:text-cream transition"
        >
          ← back
        </button>
        <span
          className="sticker bg-magenta text-cream"
          style={{ '--sticker-tilt': '2deg' }}
        >
          step 1 / 4 · mood
        </span>
      </header>

      <div className="relative z-10 flex-1 flex flex-col px-5 pt-8 max-w-xl mx-auto w-full stagger">
        <h1 className="text-mega tight">
          what&apos;s
          <br />
          the <span className="text-magenta">vibe</span>?
        </h1>
        <p className="mt-4 text-lead text-cream-muted max-w-md">
          pick one, two, or all six.
          <span className="annotated text-acid ml-2">be honest.</span>
        </p>

        <div className="mt-8">
          <MoodGrid
            selected={state.draft.mood}
            onChange={(m) => dispatch({ type: 'SET_MOOD', mood: m })}
          />
        </div>

        <div className="mt-auto pt-10 pb-8">
          <button
            disabled={state.draft.mood.length === 0}
            onClick={() => nav('/find')}
            className="btn-pill w-full bg-cream text-canvas hover:bg-cream-200 disabled:bg-canvas-600 disabled:text-cream-dim"
          >
            next: occasion →
          </button>
          {state.draft.mood.length === 0 && (
            <p className="mt-3 text-center text-caption text-cream-dim font-mono">
              ↑ pick at least one
            </p>
          )}
        </div>
      </div>
    </section>
  )
}
