// ConsentRoute — first-run, blocking consent screen (DPDP Act 2023).
// Shown once on fresh install; re-shown if CONSENT_VERSION bumps or consent is cleared.

import { useState } from 'react'
import { Link } from 'react-router-dom'
import { setConsent } from '../lib/consent'

export default function ConsentRoute({ onDone }) {
  const [ai,        setAi]        = useState(true)   // AI-powered search — on by default
  const [location,  setLocation]  = useState(false)  // optional
  const [analytics, setAnalytics] = useState(false)  // optional

  function handleAccept() {
    setConsent({ ai, location, analytics })
    onDone?.()
  }

  return (
    <section className="stage flex flex-col items-center justify-center min-h-screen px-5 py-10">
      {/* Ambient glow behind the card */}
      <span
        aria-hidden
        className="fixed inset-0 pointer-events-none"
        style={{ background: 'radial-gradient(ellipse 60% 40% at 50% 30%, rgba(255,0,122,0.12) 0%, transparent 70%)' }}
      />

      <div
        className="relative z-10 w-full max-w-md surface px-6 py-8"
        style={{ animation: 'staggerIn 0.55s ease-out both' }}
      >
        {/* Header */}
        <div className="mb-6">
          <span
            className="sticker bg-magenta text-cream inline-flex mb-4"
            style={{ '--sticker-tilt': '1.5deg' }}
          >
            ✦ one sec
          </span>
          <h1 className="display text-h1 tight text-cream leading-tight">
            before we<br />
            <span className="text-magenta">begin.</span>
          </h1>
          <p className="mt-3 text-lead text-cream-muted leading-snug">
            restrobomb uses your data only for what you allow. choose below.
          </p>
        </div>

        {/* Consent items */}
        <div className="flex flex-col gap-3 mb-7">
          {/* AI search — toggleable but required for full experience */}
          <ConsentItem
            id="consent-ai"
            checked={ai}
            onChange={setAi}
            label="AI-powered search"
            accentClass="text-acid"
            badge="recommended"
            badgeClass="bg-acid/15 text-acid"
            description={
              <>
                We send your <strong className="text-cream">search text</strong> — not your identity or
                location — to trusted third-party <strong className="text-cream">AI providers</strong> to
                understand it. Disable to use keyword search only.
              </>
            }
          />

          {/* Location */}
          <ConsentItem
            id="consent-location"
            checked={location}
            onChange={setLocation}
            label="Use my location"
            accentClass="text-flame"
            badge="optional"
            badgeClass="bg-flame/15 text-flame"
            description="to find places near you. we never store your coordinates."
          />

          {/* Analytics */}
          <ConsentItem
            id="consent-analytics"
            checked={analytics}
            onChange={setAnalytics}
            label="Anonymous analytics"
            accentClass="text-cyan"
            badge="optional"
            badgeClass="bg-cyan/15 text-cyan"
            description="anonymous usage data to help improve the app. no ads, no profiling."
          />
        </div>

        {/* Legal links */}
        <p className="text-micro font-mono uppercase tracking-[0.16em] text-cream-dim mb-5 text-center leading-relaxed">
          by continuing you agree to our{' '}
          <Link to="/privacy" className="text-magenta underline decoration-magenta/40 hover:decoration-magenta transition">
            privacy policy
          </Link>
          {' '}+{' '}
          <Link to="/terms" className="text-magenta underline decoration-magenta/40 hover:decoration-magenta transition">
            terms
          </Link>
        </p>

        {/* CTA */}
        <button
          onClick={handleAccept}
          className="w-full min-h-[56px] px-6 py-3 rounded-chip bg-magenta text-cream display text-h3 lowercase tight hover:brightness-110 active:scale-[0.98] transition will-change-transform"
          style={{ boxShadow: '0 0 0 1px rgba(255,0,122,0.4), 0 8px 32px -8px rgba(255,0,122,0.6)' }}
        >
          {ai ? 'accept & continue →' : 'continue with keyword search →'}
        </button>

        {!ai && (
          <p className="mt-3 text-center text-micro font-mono uppercase tracking-[0.16em] text-cream-dim">
            AI search disabled — results may be less relevant
          </p>
        )}
      </div>
    </section>
  )
}

function ConsentItem({ id, checked, onChange, label, accentClass, badge, badgeClass, description }) {
  return (
    <label
      htmlFor={id}
      className="relative surface-subtle rounded-card px-4 py-4 flex items-start gap-4 cursor-pointer hover:bg-canvas-700/60 transition group"
    >
      {/* Toggle */}
      <div className="relative flex-shrink-0 mt-0.5">
        <input
          id={id}
          type="checkbox"
          className="sr-only"
          checked={checked}
          onChange={(e) => onChange(e.target.checked)}
        />
        <div
          className={`w-10 h-6 rounded-full transition-colors ${checked ? 'bg-magenta' : 'bg-canvas-600'}`}
          style={checked ? { boxShadow: '0 0 8px rgba(255,0,122,0.5)' } : {}}
        >
          <div
            className={`absolute top-1 h-4 w-4 rounded-full bg-cream transition-transform ${checked ? 'translate-x-5' : 'translate-x-1'}`}
          />
        </div>
      </div>

      {/* Text */}
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap mb-1">
          <span className={`display text-h3 lowercase tight ${accentClass}`}>{label}</span>
          <span className={`text-micro font-mono uppercase tracking-[0.14em] px-1.5 py-0.5 rounded ${badgeClass}`}>
            {badge}
          </span>
        </div>
        <p className="text-caption text-cream-muted leading-snug">{description}</p>
      </div>
    </label>
  )
}
