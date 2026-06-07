// ComingSoonRoute — when geolocation says the user isn't in Mumbai.
// Capture phone, hint at incoming city expansion.

import { useState } from 'react'
import { useLocation, Link } from 'react-router-dom'
import { useFinderAPI } from '../hooks/useFinderAPI'
import { track } from '../lib/track'

export default function ComingSoonRoute() {
  const { state } = useLocation()
  const api = useFinderAPI()
  const [phone, setPhone] = useState('')
  const [submitted, setSubmitted] = useState(false)
  const [error, setError] = useState('')
  const city = state?.city || 'your city'
  const cityCap = city.charAt(0).toUpperCase() + city.slice(1)

  async function submit(e) {
    e.preventDefault()
    setError('')
    try {
      await api.post('/waitlist', { city, phone })
      track('waitlist_joined', { area: city })
      setSubmitted(true)
    } catch (err) {
      setError(err.message)
    }
  }

  return (
    <section className="stage flex flex-col">
      <header className="relative z-10 px-5 pt-5 flex items-center justify-between">
        <Link
          to="/"
          className="text-cream-muted text-caption font-mono uppercase tracking-[0.18em] hover:text-cream transition"
        >
          ← back
        </Link>
        <span
          className="sticker bg-canvas-600 text-cream"
          style={{ '--sticker-tilt': '-3deg' }}
        >
          beta · mumbai only
        </span>
      </header>

      <div className="relative z-10 flex-1 flex flex-col justify-center px-5 max-w-xl mx-auto w-full stagger">
        <p className="text-micro font-mono uppercase tracking-[0.18em] text-cyan mb-3">
          ↑ {cityCap} detected
        </p>

        <h1 className="text-hero tight">
          we&apos;re not in
          <br />
          <span className="text-cyan">{city.toLowerCase()}</span>
          <span className="text-magenta">.</span>
          <br />
          <span className="text-cream-muted text-mega">yet.</span>
        </h1>

        <p className="mt-7 text-lead text-cream-muted max-w-md">
          drop your number — we&apos;ll ping when we go live in {cityCap}.
          <span className="annotated text-acid ml-1">no spam, promise.</span>
        </p>

        {submitted ? (
          <div
            className="mt-8 surface p-6"
            style={{ animation: 'staggerIn 0.6s ease-out both' }}
          >
            <span
              className="sticker bg-acid text-canvas mb-4 inline-flex"
              style={{ '--sticker-tilt': '-4deg' }}
            >
              ✓ on the list
            </span>
            <p className="mt-3 display text-h2 tight">
              see you in {cityCap}.
            </p>
            <p className="mt-3 text-caption text-cream-muted">
              meanwhile, if you find yourself in mumbai, you know where to come.
            </p>
            <Link
              to="/"
              className="mt-5 inline-block text-flame font-mono text-caption uppercase tracking-[0.18em] hover:text-flame-400 transition"
            >
              ← back home
            </Link>
          </div>
        ) : (
          <form onSubmit={submit} className="mt-8 flex flex-col gap-3">
            <input
              type="tel"
              required
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+91 9XXXXXXXXX"
              className="bg-canvas-700 text-cream rounded-card px-5 py-5 display text-h2 placeholder:text-cream-dim outline-none focus:shadow-[0_0_0_2px_#00d9ff]"
            />
            <button
              type="submit"
              className="btn-pill bg-cyan text-canvas hover:bg-cyan-glow shadow-glow-cyan"
            >
              notify me when live →
            </button>
            {error && (
              <p className="text-magenta font-mono text-caption">{error}</p>
            )}
          </form>
        )}
      </div>

      <footer className="relative z-10 px-5 pb-5 text-micro font-mono uppercase tracking-[0.2em] text-cream-dim">
        delhi · bangalore · pune · hyderabad — soon
      </footer>
    </section>
  )
}
