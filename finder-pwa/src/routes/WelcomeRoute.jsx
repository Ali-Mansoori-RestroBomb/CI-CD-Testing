// WelcomeRoute — two-step entry:
//   step 1: CinematicWelcome hero
//   step 2: MoodGrid → on confirm, push to /find for the rest of the flow
// Geolocation auto-routes non-Mumbai users to /coming-soon.

import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { CinematicWelcome } from '../components/finder/CinematicWelcome'
import { MoodGrid } from '../components/finder/MoodGrid'
import { useGeoCity } from '../hooks/useGeoCity'
import { useFinderSession } from '../context/FinderSessionContext'

export default function WelcomeRoute() {
  const nav = useNavigate()
  const geo = useGeoCity()
  const { state, dispatch } = useFinderSession()
  const [step, setStep] = useState('hero')

  // Out-of-area auto-redirect
  useEffect(() => {
    if (geo.state === 'ready' && !geo.isLive) {
      nav('/coming-soon', { state: { city: geo.city, message: geo.message } })
    }
  }, [geo, nav])

  if (step === 'hero') {
    return <CinematicWelcome onStart={() => setStep('mood')} city={geo.city || 'mumbai'} />
  }

  // Step 2: mood selection
  return (
    <section className="stage flex flex-col">
      {/* Top bar — back + step indicator */}
      <header className="relative z-10 px-5 pt-5 flex items-center justify-between">
        <button
          onClick={() => setStep('hero')}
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
