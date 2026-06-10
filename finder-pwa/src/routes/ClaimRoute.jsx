// ClaimRoute — /claim/:receiptId — Restaurant owner claim flow.
// This page is for RESTAURANT OWNERS, not diners. It bypasses the diner
// consent gate (see App.jsx PRE_CONSENT_PATHS extension).
//
// On mount:
//   1. Fires redemption_screen_shown event (analytics, best-effort)
//   2. Calls POST /finder/claim/:receiptId/start → gets restaurant name
//
// Submit: POST /finder/claim/:receiptId/complete with { ownerPhone }
// Success: show confirmation screen.

import { useEffect, useState } from 'react'
import { useParams, useSearchParams } from 'react-router-dom'
import { track } from '../lib/track'

const BASE = import.meta.env.VITE_FINDER_API || ''

class NotFoundError extends Error {
  constructor(msg) {
    super(msg)
    this.name = 'NotFoundError'
  }
}

async function claimPost(path, body) {
  const res = await fetch(`${BASE}/finder${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    if (res.status === 404) throw new NotFoundError(data.detail || 'receipt not found')
    throw new Error(data.detail || `HTTP ${res.status}`)
  }
  return data
}

export default function ClaimRoute() {
  const { receiptId } = useParams()
  const [searchParams] = useSearchParams()
  const restaurantIdFromURL = searchParams.get('r') || ''

  const [phase, setPhase] = useState('loading') // loading | form | submitting | done | error
  const [restaurantName, setRestaurantName] = useState('')
  const [restaurantId, setRestaurantId]     = useState(restaurantIdFromURL)
  const [phone, setPhone]   = useState('')
  const [errorMsg, setErrorMsg] = useState('')

  useEffect(() => {
    // Fire analytics — best-effort, ignore failures
    try {
      track('redemption_screen_shown', {
        props: { receiptId, restaurantId: restaurantIdFromURL },
      })
    } catch { /* ignore */ }

    // Call start endpoint to register claim_started + get restaurant name
    claimPost(`/claim/${receiptId}/start`)
      .then((data) => {
        setRestaurantId(data.restaurant_id || restaurantIdFromURL)
        setRestaurantName(data.name || '')
        setPhase('form')
      })
      .catch((err) => {
        if (err instanceof NotFoundError) {
          // Receipt ID is invalid or expired — show the error state
          setPhase('error')
        } else {
          // Transient/network error — still show the form so the owner isn't blocked
          setPhase('form')
        }
      })
  }, [receiptId, restaurantIdFromURL]) // eslint-disable-line react-hooks/exhaustive-deps

  async function handleSubmit(e) {
    e.preventDefault()
    if (!phone.trim()) {
      setErrorMsg('Please enter your phone number.')
      return
    }
    setPhase('submitting')
    setErrorMsg('')
    try {
      await claimPost(`/claim/${receiptId}/complete`, { ownerPhone: phone.trim() })
      setPhase('done')
    } catch (err) {
      setErrorMsg(err.message || 'Something went wrong. Please try again.')
      setPhase('form')
    }
  }

  const displayName = restaurantName || restaurantId || 'your restaurant'

  return (
    <section className="stage flex flex-col items-center justify-center min-h-screen px-5 py-10">
      {/* Ambient glow */}
      <span
        aria-hidden
        className="fixed inset-0 pointer-events-none"
        style={{
          background:
            'radial-gradient(ellipse 60% 40% at 50% 30%, rgba(255,0,122,0.10) 0%, transparent 70%)',
        }}
      />

      <div
        className="relative z-10 w-full max-w-md surface px-6 py-8"
        style={{ animation: 'staggerIn 0.55s ease-out both' }}
      >
        {phase === 'loading' && (
          <div className="flex flex-col items-center gap-4 py-8">
            <span className="sticker bg-magenta text-cream inline-flex" style={{ '--sticker-tilt': '-1deg' }}>
              ✦ loading
            </span>
            <p className="text-cream-muted text-center">setting things up…</p>
          </div>
        )}

        {(phase === 'form' || phase === 'submitting') && (
          <>
            <div className="mb-6">
              <span
                className="sticker bg-acid text-ink inline-flex mb-4"
                style={{ '--sticker-tilt': '-1.5deg' }}
              >
                ✦ claim your profile
              </span>
              <h1 className="display text-h1 tight text-cream leading-tight">
                {displayName}
              </h1>
              <p className="mt-3 text-lead text-cream-muted leading-snug">
                Your restaurant is getting noticed. Enter your number and
                we&apos;ll walk you through your free profile — no app needed.
              </p>
            </div>

            <form onSubmit={handleSubmit} className="flex flex-col gap-4">
              <label className="flex flex-col gap-1">
                <span className="text-micro font-mono uppercase tracking-[0.12em] text-cream-dim">
                  your phone number
                </span>
                <input
                  type="tel"
                  inputMode="tel"
                  placeholder="+91 98765 43210"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  disabled={phase === 'submitting'}
                  className="w-full rounded-xl border border-white/10 bg-white/5 px-4 py-3 text-cream placeholder:text-cream-dim focus:outline-none focus:ring-2 focus:ring-magenta/60 transition"
                  autoComplete="tel"
                />
              </label>

              {errorMsg && (
                <p className="text-sm text-flame" role="alert">{errorMsg}</p>
              )}

              <button
                type="submit"
                disabled={phase === 'submitting' || !phone.trim()}
                className="btn-pill bg-magenta text-cream w-full mt-2"
              >
                {phase === 'submitting' ? 'sending…' : 'Claim my free profile →'}
              </button>
            </form>
          </>
        )}

        {phase === 'done' && (
          <div className="flex flex-col items-center gap-5 py-4 text-center">
            <span
              className="sticker bg-acid text-ink inline-flex"
              style={{ '--sticker-tilt': '1deg' }}
            >
              ✅ you&apos;re on the list
            </span>
            <h2 className="display text-h1 tight text-cream leading-tight">
              We&apos;ll be in touch.
            </h2>
            <p className="text-lead text-cream-muted leading-snug max-w-xs">
              Our team will reach out to help you set up{' '}
              <strong className="text-cream">{displayName}</strong>&apos;s profile on
              RestroFinder. Keep an eye on {phone || 'your number'}.
            </p>
          </div>
        )}

        {phase === 'error' && (
          <div className="flex flex-col items-center gap-4 py-8 text-center">
            <span className="sticker bg-flame text-cream inline-flex" style={{ '--sticker-tilt': '-1deg' }}>
              ✦ oops
            </span>
            <p className="text-cream-muted">
              Something went wrong. Please tap the link in your WhatsApp message again.
            </p>
          </div>
        )}
      </div>
    </section>
  )
}
