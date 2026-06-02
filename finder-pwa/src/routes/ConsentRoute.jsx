// ConsentRoute — first-run, blocking consent screen (DPDP Act 2023).
// Shown once on fresh install; re-shown if CONSENT_VERSION bumps or consent is cleared.
//
// Pattern: one "Accept & continue" button grants all four purposes (cookie-banner
// smart-default). A collapsible "Manage preferences" section lets users fine-tune
// before accepting — DPDP "specific/free" consent for optional purposes.

import { useState } from 'react'
import { Link } from 'react-router-dom'
import { setConsent } from '../lib/consent'

export default function ConsentRoute({ onDone }) {
  // Manage-preferences panel state
  const [showManage, setShowManage] = useState(false)

  // Granular state — shown only when "Manage preferences" is expanded
  const [ai,         setAi]        = useState(true)   // default on — required for core AI search
  const [location,   setLocation]  = useState(true)   // default on — expected for a restaurant finder
  const [analytics,  setAnalytics] = useState(true)   // default on — anonymous improvement
  const [improveAi,  setImproveAi] = useState(true)   // default on — anonymized AI training

  // DPDP §10 — children's data: user must confirm they are 13 or older before accepting
  const [ageOk, setAgeOk] = useState(false)

  // One-tap accept: grants all four purposes
  function handleAcceptAll() {
    setConsent({ ai: true, location: true, analytics: true, improve_ai: true, age_ok: true })
    onDone?.()
  }

  // Save with whatever the user chose in the Manage panel
  function handleSavePreferences() {
    setConsent({ ai, location, analytics, improve_ai: improveAi, age_ok: true })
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
            here&apos;s how restrobomb uses your data — and why.
          </p>
        </div>

        {/* Disclosure list (read-only, always visible) */}
        <ul className="flex flex-col gap-3 mb-6" aria-label="data use summary">
          <DisclosureItem
            icon="✦"
            accentClass="text-acid"
            label={<><strong className="text-cream">Your search text</strong> → sent to trusted third-party AI providers to understand it.</>}
            detail="They do not train on your data (Anthropic, OpenAI data-processing agreements)."
          />
          <DisclosureItem
            icon="◎"
            accentClass="text-flame"
            label={<><strong className="text-cream">Your location</strong> → to find places near you.</>}
            detail="We never store raw coordinates."
          />
          <DisclosureItem
            icon="◈"
            accentClass="text-cyan"
            label={<><strong className="text-cream">Anonymous usage</strong> → to improve our recommendations, and in future train our own AI.</>}
            detail="Anonymized — your identity is removed before any use."
          />
        </ul>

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

        {/* DPDP §10 — age confirmation (required gate, separate from purpose toggles) */}
        <label className="flex items-center gap-3 mb-4 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={ageOk}
            onChange={(e) => setAgeOk(e.target.checked)}
            className="w-4 h-4 rounded accent-magenta flex-shrink-0"
            aria-label="I confirm I'm 13 or older"
          />
          <span className="text-micro font-mono uppercase tracking-[0.13em] text-cream-muted leading-snug">
            I confirm I&apos;m 13 or older
          </span>
        </label>

        {/* Primary CTA */}
        {!showManage && (
          <button
            onClick={handleAcceptAll}
            disabled={!ageOk}
            className="w-full min-h-[56px] px-6 py-3 rounded-chip bg-magenta text-cream display text-h3 lowercase tight hover:brightness-110 active:scale-[0.98] transition will-change-transform disabled:opacity-40 disabled:cursor-not-allowed disabled:active:scale-100"
            style={ageOk ? { boxShadow: '0 0 0 1px rgba(255,0,122,0.4), 0 8px 32px -8px rgba(255,0,122,0.6)' } : {}}
          >
            accept &amp; continue →
          </button>
        )}

        {/* Manage preferences toggle */}
        <div className="mt-3 text-center">
          <button
            onClick={() => setShowManage((v) => !v)}
            className="text-micro font-mono uppercase tracking-[0.16em] text-cream-dim hover:text-cream-muted transition underline decoration-cream-dim/40 hover:decoration-cream-muted/60"
            aria-expanded={showManage}
            aria-controls="manage-preferences-panel"
          >
            {showManage ? '↑ hide preferences' : 'manage preferences'}
          </button>
        </div>

        {/* Granular toggles — collapsed by default */}
        {showManage && (
          <div id="manage-preferences-panel" className="mt-5 flex flex-col gap-3">
            <PreferenceToggle
              id="pref-ai"
              label="AI-powered search"
              accentClass="text-acid"
              detail="send search text to AI providers for natural-language results"
              checked={ai}
              onChange={setAi}
            />
            <PreferenceToggle
              id="pref-location"
              label="Use my location"
              accentClass="text-flame"
              detail="find restaurants near you"
              checked={location}
              onChange={setLocation}
            />
            <PreferenceToggle
              id="pref-analytics"
              label="Anonymous analytics"
              accentClass="text-cyan"
              detail="anonymous usage data to improve the app — no ads, no profiling"
              checked={analytics}
              onChange={setAnalytics}
            />
            <PreferenceToggle
              id="pref-improve-ai"
              label="Help improve our AI"
              accentClass="text-magenta"
              detail="use my anonymized data to improve recommendations and, in future, train our own models — your identity is removed"
              checked={improveAi}
              onChange={setImproveAi}
            />

            <button
              onClick={handleSavePreferences}
              disabled={!ageOk}
              className="w-full mt-2 min-h-[56px] px-6 py-3 rounded-chip bg-magenta text-cream display text-h3 lowercase tight hover:brightness-110 active:scale-[0.98] transition will-change-transform disabled:opacity-40 disabled:cursor-not-allowed disabled:active:scale-100"
              style={ageOk ? { boxShadow: '0 0 0 1px rgba(255,0,122,0.4), 0 8px 32px -8px rgba(255,0,122,0.6)' } : {}}
            >
              save &amp; continue →
            </button>
          </div>
        )}
      </div>
    </section>
  )
}

function DisclosureItem({ icon, accentClass, label, detail }) {
  return (
    <li className="surface-subtle rounded-card px-4 py-3 flex items-start gap-3">
      <span className={`flex-shrink-0 mt-0.5 text-base ${accentClass}`} aria-hidden>{icon}</span>
      <div className="flex-1 min-w-0">
        <p className="text-lead text-cream-muted leading-snug">{label}</p>
        <p className="mt-1 text-micro font-mono uppercase tracking-[0.13em] text-cream-dim leading-snug">{detail}</p>
      </div>
    </li>
  )
}

function PreferenceToggle({ id, label, detail, checked, accentClass, onChange }) {
  return (
    <label
      htmlFor={id}
      className="relative surface-subtle rounded-card px-4 py-3 flex items-center gap-4 cursor-pointer hover:bg-canvas-700/60 transition"
    >
      {/* Text */}
      <div className="flex-1 min-w-0">
        <span className={`display text-h3 lowercase tight block ${accentClass}`}>{label}</span>
        <span className="text-micro font-mono uppercase tracking-[0.13em] text-cream-dim mt-0.5 block leading-snug">
          {detail}
        </span>
      </div>
      {/* Toggle */}
      <div className="relative flex-shrink-0">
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
    </label>
  )
}
