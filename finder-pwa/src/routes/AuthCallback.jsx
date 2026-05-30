// AuthCallback — landing page for /auth/callback.
//
// Supabase puts the session tokens in the URL hash after an OAuth redirect.
// The supabase-js client detects and consumes the hash automatically via
// detectSessionInUrl: true. We just need a pleasant splash while that happens,
// then redirect home.

import { useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase, isSupabaseConfigured } from '../lib/supabase'
import { track } from '../lib/track'

export default function AuthCallback() {
  const nav = useNavigate()

  useEffect(() => {
    if (!isSupabaseConfigured) {
      nav('/', { replace: true })
      return
    }

    // getSession() resolves once the client has parsed + stored the hash tokens.
    supabase.auth.getSession().then(({ data }) => {
      if (data?.session) track('login_completed', {})
      nav('/', { replace: true })
    })
  }, [nav])

  return (
    <section className="stage flex flex-col items-center justify-center min-h-screen px-5 text-center">
      <p className="display text-h2 text-cream-muted" style={{ animation: 'staggerIn 0.7s ease-out both' }}>
        logging you in…
      </p>
      <p className="mt-3 text-caption font-mono text-cream-dim uppercase tracking-[0.18em]">
        one moment
      </p>
    </section>
  )
}
