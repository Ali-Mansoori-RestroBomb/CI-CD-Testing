// LoginPrompt — modal that appears after the user tags their first vibe.
//
// PRD §6: auth is gated behind proof-of-taste — we don't push login on landing,
// we ambush the user at the moment they've already shown they care.
//
// Dismissed state is stored in localStorage (finder.loginDismissedAt) with a
// 30-day cooldown so we never block the experience.
//
// When Supabase is not configured (dev without .env), renders a single
// "login coming soon" pill in place of the OAuth buttons.

import { useEffect } from 'react'
import { isSupabaseConfigured } from '../../lib/supabase'
import { useFinderAuth } from '../../hooks/useFinderAuth'
import { track } from '../../lib/track'

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000

export function isDismissed() {
  try {
    const ts = localStorage.getItem('finder.loginDismissedAt')
    if (!ts) return false
    return Date.now() - Number(ts) < THIRTY_DAYS_MS
  } catch {
    return false
  }
}

function GoogleIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path
        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
        fill="#4285F4"
      />
      <path
        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
        fill="#34A853"
      />
      <path
        d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l3.66-2.84z"
        fill="#FBBC05"
      />
      <path
        d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
        fill="#EA4335"
      />
    </svg>
  )
}

function AppleIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="currentColor">
      <path d="M18.71 19.5c-.83 1.24-1.71 2.45-3.05 2.47-1.34.03-1.77-.79-3.29-.79-1.53 0-2 .77-3.27.82-1.31.05-2.3-1.32-3.14-2.53C4.25 17 2.94 12.45 4.7 9.39c.87-1.52 2.43-2.48 4.12-2.51 1.28-.02 2.5.87 3.29.87.78 0 2.26-1.07 3.8-.91.65.03 2.47.26 3.64 1.98-.09.06-2.17 1.28-2.15 3.81.03 3.02 2.65 4.03 2.68 4.04-.03.07-.42 1.44-1.38 2.83M13 3.5c.73-.83 1.94-1.46 2.94-1.5.13 1.17-.34 2.35-1.04 3.19-.69.85-1.83 1.51-2.95 1.42-.15-1.15.41-2.35 1.05-3.11z" />
    </svg>
  )
}

export function LoginPrompt({ onDismiss }) {
  const { signInWithGoogle, signInWithApple } = useFinderAuth()
  useEffect(() => { track('login_prompt_shown', {}) }, [])

  function dismiss() {
    try {
      localStorage.setItem('finder.loginDismissedAt', String(Date.now()))
    } catch { /* quota full — ignore */ }
    onDismiss?.()
  }

  return (
    // Backdrop — click outside dismisses
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center px-4 pb-6 sm:pb-0"
      style={{ background: 'rgba(10,10,10,0.80)', backdropFilter: 'blur(6px)', WebkitBackdropFilter: 'blur(6px)' }}
      onClick={(e) => { if (e.target === e.currentTarget) dismiss() }}
    >
      <div
        className="relative w-full max-w-md rounded-card px-7 py-8"
        style={{
          background: 'linear-gradient(180deg, #1c1c1c, #141414)',
          boxShadow: '0 0 0 1px rgba(255,0,122,0.35), 0 0 0 1px rgba(196,255,0,0.12) inset, 0 40px 80px -20px rgba(0,0,0,0.8)',
          animation: 'staggerIn 0.55s cubic-bezier(0.22,1,0.36,1) both',
        }}
      >
        {/* Accent glow strip */}
        <span
          aria-hidden
          className="absolute top-0 left-1/2 -translate-x-1/2 w-2/3 h-px"
          style={{ background: 'linear-gradient(90deg, transparent, #ff007a, #c4ff00, transparent)' }}
        />

        <h2 className="display text-h1 tight lowercase text-cream leading-[0.92]">
          save your taste.
        </h2>
        <p className="mt-3 text-lead text-cream-muted leading-snug">
          two taps. so your picks follow you to your next phone.
        </p>

        <div className="mt-7 flex flex-col gap-3">
          {isSupabaseConfigured ? (
            <>
              <button
                onClick={signInWithGoogle}
                className="btn-pill w-full bg-canvas-700 text-cream hover:bg-canvas-600"
                style={{ border: '1px solid rgba(255,255,255,0.1)' }}
              >
                <GoogleIcon />
                continue with google
              </button>

              <button
                onClick={signInWithApple}
                className="btn-pill w-full bg-cream text-canvas hover:bg-cream-200"
              >
                <AppleIcon />
                continue with apple
              </button>
            </>
          ) : (
            <span
              className="btn-pill w-full bg-canvas-600 text-cream-muted cursor-default"
              style={{ border: '1px solid rgba(255,255,255,0.08)' }}
            >
              login coming soon
            </span>
          )}
        </div>

        <button
          onClick={dismiss}
          className="mt-5 w-full text-center text-caption font-mono uppercase tracking-[0.16em] text-cream-dim hover:text-cream-muted transition-colors"
        >
          maybe later
        </button>
      </div>
    </div>
  )
}
